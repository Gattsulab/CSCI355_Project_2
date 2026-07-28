// ============================================================================
// routes/plans.js — CRUD for plans and their schedule items, plus the
// AI-generation endpoint that talks to the Gemini API.
//
// Mounted at /api/plans in server.js. Every route here runs through
// requireAuth first (see router.use below), and every query is scoped to
// req.session.userId — a signed-in user can only ever read/edit/delete
// their own data, even if they guess another user's plan/item ID.
// ============================================================================

const express = require('express');
const pool = require('../db/pool');
const requireAuth = require('../middleware/requireAuth');
const { generateSchedule } = require('../services/gemini');

const router = express.Router();
router.use(requireAuth); // everything below this line requires a signed-in session

// ---------------------------------------------------------------------------
// POST /api/plans  — CREATE
// The core AI feature: takes a raw task dump, sends it to Gemini, and stores
// both the plan and the generated schedule items as one atomic transaction
// (either all rows get written, or none do — see BEGIN/COMMIT/ROLLBACK).
// ---------------------------------------------------------------------------
router.post('/', async (req, res) => {
  const { title, raw_input } = req.body || {};
  if (!raw_input || !raw_input.trim()) {
    return res.status(400).json({ error: 'Describe your tasks before generating a schedule.' });
  }

  const client = await pool.connect(); // dedicated client, needed for a multi-statement transaction
  try {
    // --- Step 1: call the AI to turn free text into structured items ---
    let items;
    try {
      items = await generateSchedule(raw_input);
    } catch (aiErr) {
      console.error('Gemini generation error:', aiErr);
      return res.status(502).json({ error: aiErr.message || 'The AI scheduler could not process that input.' });
    }

    if (items.length === 0) {
      return res.status(422).json({ error: 'The AI could not find any actionable tasks in that input. Try adding more detail.' });
    }

    // --- Step 2: persist the plan + all its items together ---
    await client.query('BEGIN');

    const planResult = await client.query(
      `INSERT INTO plans (user_id, title, raw_input)
       VALUES ($1, $2, $3)
       RETURNING id, title, raw_input, created_at`,
      [req.session.userId, (title && title.trim()) || 'Untitled plan', raw_input]
    );
    const plan = planResult.rows[0];

    const insertedItems = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const itemResult = await client.query(
        `INSERT INTO schedule_items (plan_id, day_label, start_time, end_time, task, priority, notes, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, day_label, start_time, end_time, task, priority, notes, is_done, sort_order`,
        [plan.id, it.day_label, it.start_time, it.end_time, it.task, it.priority, it.notes, i]
      );
      insertedItems.push(itemResult.rows[0]);
    }

    await client.query('COMMIT');
    return res.status(201).json({ plan: { ...plan, items: insertedItems } });
  } catch (err) {
    // If anything failed after BEGIN, undo any partial inserts rather than
    // leaving a plan with no items (or half-written items) in the database.
    await client.query('ROLLBACK');
    console.error('Create plan error:', err);
    return res.status(500).json({ error: 'Something went wrong generating your schedule.' });
  } finally {
    client.release(); // always return the client to the pool
  }
});

// ---------------------------------------------------------------------------
// GET /api/plans  — READ (list)
// Returns every plan belonging to the signed-in user, most recent first.
// Used to populate the plan list in the dashboard's left panel.
// ---------------------------------------------------------------------------
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, raw_input, created_at
       FROM plans WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.session.userId]
    );
    return res.json({ plans: result.rows });
  } catch (err) {
    console.error('List plans error:', err);
    return res.status(500).json({ error: 'Could not load your plans.' });
  }
});

// ---------------------------------------------------------------------------
// GET /api/plans/:id  — READ (single, with items)
// Returns one plan plus its full schedule, ordered the way it should render
// on screen (by sort_order, then start_time as a tiebreaker).
// ---------------------------------------------------------------------------
router.get('/:id', async (req, res) => {
  try {
    // user_id = $2 in the WHERE clause is the ownership check — a plan that
    // exists but belongs to someone else returns 0 rows, same as if it
    // didn't exist at all.
    const planResult = await pool.query(
      `SELECT id, title, raw_input, created_at FROM plans WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.session.userId]
    );
    if (planResult.rows.length === 0) {
      return res.status(404).json({ error: 'Plan not found.' });
    }

    const itemsResult = await pool.query(
      `SELECT id, day_label, start_time, end_time, task, priority, notes, is_done, sort_order
       FROM schedule_items WHERE plan_id = $1
       ORDER BY sort_order ASC, start_time ASC`,
      [req.params.id]
    );

    return res.json({ plan: { ...planResult.rows[0], items: itemsResult.rows } });
  } catch (err) {
    console.error('Get plan error:', err);
    return res.status(500).json({ error: 'Could not load that plan.' });
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/plans/:id  — DELETE (whole plan)
// Deleting the plan row is enough — the ON DELETE CASCADE foreign key in
// schema.sql automatically deletes all of its schedule_items too.
// ---------------------------------------------------------------------------
router.delete('/:id', async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM plans WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.session.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Plan not found.' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Delete plan error:', err);
    return res.status(500).json({ error: 'Could not delete that plan.' });
  }
});

// ---------------------------------------------------------------------------
// PUT /api/plans/:planId/items/:itemId  — UPDATE (single item)
// Lets the user edit a schedule item's time/task/priority/notes, or toggle
// is_done. Any field left out of the request body is left unchanged
// (that's what COALESCE($n, column) does below).
// ---------------------------------------------------------------------------
router.put('/:planId/items/:itemId', async (req, res) => {
  const { day_label, start_time, end_time, task, priority, notes, is_done } = req.body || {};
  const allowedPriority = new Set(['low', 'medium', 'high']);
  const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;

  try {
    // Ownership check: the item must belong to a plan owned by this user.
    // Joining through plans is what prevents editing someone else's item
    // even if you know its raw ID.
    const owns = await pool.query(
      `SELECT si.id FROM schedule_items si
       JOIN plans p ON p.id = si.plan_id
       WHERE si.id = $1 AND si.plan_id = $2 AND p.user_id = $3`,
      [req.params.itemId, req.params.planId, req.session.userId]
    );
    if (owns.rows.length === 0) {
      return res.status(404).json({ error: 'Schedule item not found.' });
    }

    // Validate only the fields that were actually sent.
    if (start_time !== undefined && !timeRe.test(start_time)) {
      return res.status(400).json({ error: 'start_time must be in HH:MM 24-hour format.' });
    }
    if (end_time !== undefined && !timeRe.test(end_time)) {
      return res.status(400).json({ error: 'end_time must be in HH:MM 24-hour format.' });
    }
    if (priority !== undefined && !allowedPriority.has(priority)) {
      return res.status(400).json({ error: 'priority must be low, medium, or high.' });
    }

    const result = await pool.query(
      `UPDATE schedule_items SET
         day_label  = COALESCE($1, day_label),
         start_time = COALESCE($2, start_time),
         end_time   = COALESCE($3, end_time),
         task       = COALESCE($4, task),
         priority   = COALESCE($5, priority),
         notes      = COALESCE($6, notes),
         is_done    = COALESCE($7, is_done)
       WHERE id = $8
       RETURNING id, day_label, start_time, end_time, task, priority, notes, is_done, sort_order`,
      [day_label, start_time, end_time, task, priority, notes, is_done, req.params.itemId]
    );

    return res.json({ item: result.rows[0] });
  } catch (err) {
    console.error('Update item error:', err);
    return res.status(500).json({ error: 'Could not update that item.' });
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/plans/:planId/items/:itemId  — DELETE (single item)
// The USING clause joins to plans in the same query, so the ownership check
// and the delete happen atomically in one round trip.
// ---------------------------------------------------------------------------
router.delete('/:planId/items/:itemId', async (req, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM schedule_items si USING plans p
       WHERE si.plan_id = p.id AND si.id = $1 AND si.plan_id = $2 AND p.user_id = $3
       RETURNING si.id`,
      [req.params.itemId, req.params.planId, req.session.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Schedule item not found.' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Delete item error:', err);
    return res.status(500).json({ error: 'Could not delete that item.' });
  }
});

module.exports = router;
