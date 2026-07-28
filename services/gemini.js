// ============================================================================
// services/gemini.js — wraps the Gemini API call that turns a raw task dump
// into structured, validated schedule items.
//
// Used only by routes/plans.js (POST /api/plans). Kept in its own file so
// the "talk to the AI" logic is separate from the "talk to the database"
// logic in the route handler.
// ============================================================================

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// The system prompt: tells Gemini exactly what shape to respond in. We also
// set responseMimeType: 'application/json' below (Gemini-specific), which
// makes the model return valid JSON directly rather than relying purely on
// the prompt instructions.
const SYSTEM_INSTRUCTIONS = `You are a scheduling assistant. The user will give you a rough, unstructured
list of tasks, errands, and goals for a day (or a few days), sometimes with rough timing hints and
sometimes with none. Turn it into a realistic, time-blocked schedule.

Rules:
- Only use information the user actually gave you; do not invent unrelated tasks.
- Respect any explicit times, deadlines, or ordering the user mentions.
- Leave reasonable buffers between tasks (do not pack things back-to-back with zero gap unless the user implies it).
- Use 24-hour "HH:MM" time format for start_time and end_time.
- day_label should be "Today" unless the user's text implies a specific day/date, in which case use that
  (e.g. "Monday", "Tue", "Day 2").
- priority must be exactly one of: "low", "medium", "high".
- Respond with ONLY a raw JSON array (no markdown fences, no prose, no commentary) of objects shaped like:
  [{"day_label": "Today", "start_time": "09:00", "end_time": "09:30", "task": "...", "priority": "medium", "notes": "..."}]
- "notes" is optional context (why this task/time was chosen) and can be an empty string.
- If the input is empty or has no actionable tasks, respond with an empty JSON array: []`;

/**
 * Calls the Gemini API to convert a raw task dump into an array of schedule items.
 * @param {string} rawInput - the user's free-text list of tasks/goals
 * @returns {Promise<Array<{day_label, start_time, end_time, task, priority, notes}>>}
 */
async function generateSchedule(rawInput) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  // --- Step 1: build and send the request ---
  const body = {
    contents: [
      {
        role: 'user',
        parts: [{ text: `Task dump to schedule:\n\n${rawInput}` }]
      }
    ],
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTIONS }]
    },
    generationConfig: {
      temperature: 0.4,
      responseMimeType: 'application/json' // asks Gemini to guarantee valid JSON output
    }
  };

  const response = await fetch(`${GEMINI_URL}?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API error (${response.status}): ${errText || response.statusText}`);
  }

  // --- Step 2: pull the text out of the response ---
  // Gemini's response shape nests the actual text a few levels deep inside
  // candidates[0].content.parts[].text.
  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';

  // --- Step 3: parse it as JSON ---
  // Even with responseMimeType set, we defensively strip any markdown code
  // fences before parsing, in case the model wraps its output anyway.
  let items;
  try {
    const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();
    items = JSON.parse(cleaned);
  } catch (err) {
    throw new Error('Could not parse the AI response into a schedule. Please try rephrasing your task list.');
  }

  if (!Array.isArray(items)) {
    throw new Error('The AI response was not in the expected format.');
  }

  // --- Step 4: validate/sanitize every item before it can reach the DB ---
  // This is the safety net: even if the model returns something malformed
  // (bad time format, an invented priority level, an overly long string),
  // this filter/map guarantees only well-formed rows ever get inserted.
  const allowedPriority = new Set(['low', 'medium', 'high']);
  const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;

  return items
    .filter((it) => it && typeof it.task === 'string' && it.task.trim().length > 0)
    .map((it) => ({
      day_label: typeof it.day_label === 'string' && it.day_label.trim() ? it.day_label.trim() : 'Today',
      start_time: timeRe.test(it.start_time) ? it.start_time : '09:00',
      end_time: timeRe.test(it.end_time) ? it.end_time : '10:00',
      task: it.task.trim().slice(0, 255),
      priority: allowedPriority.has(it.priority) ? it.priority : 'medium',
      notes: typeof it.notes === 'string' ? it.notes.slice(0, 500) : ''
    }));
}

module.exports = { generateSchedule };
