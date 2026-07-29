// ============================================================================
// public/js/dashboard.js — all client-side logic for the main app page
//
// Sections in this file:
//   1. Auth check (redirect to sign-in if no session)
//   2. Plan list (left panel): load, render, select
//   3. New plan form: submit raw task text, get back a generated schedule
//   4. Schedule rendering (right panel): grouped by day, one row per item
//   5. Item actions: toggle done, inline edit, delete
// ============================================================================

let currentPlanId = null; // tracks which plan is currently shown on the right

document.getElementById('dateLabel').textContent = new Date().toLocaleDateString(undefined, {
  weekday: 'long', month: 'long', day: 'numeric'
});

// Small fetch wrapper so every call doesn't have to repeat the same
// headers/error-handling boilerplate. Throws on any non-2xx response so
// callers can just try/catch.
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

// ---------------------------------------------------------------------------
// 1. Auth check — runs on every page load. If /api/auth/me returns 401
// (no valid session), the user is bounced back to the sign-in page before
// they ever see the dashboard content.
// ---------------------------------------------------------------------------
async function checkAuth() {
  try {
    const data = await api('/api/auth/me');
    document.getElementById('usernameLabel').textContent = '@' + data.user.username;
  } catch (err) {
    window.location.href = '/signin.html';
  }
}

document.getElementById('signOutBtn').addEventListener('click', async () => {
  await api('/api/auth/signout', { method: 'POST' });
  window.location.href = '/signin.html';
});

// ---------------------------------------------------------------------------
// 2. Plan list — fetches every plan belonging to the signed-in user and
// renders it as a clickable list item. selectId lets the caller mark one
// entry as "active" (used right after creating a new plan).
// ---------------------------------------------------------------------------
async function loadPlans(selectId) {
  const data = await api('/api/plans');
  const list = document.getElementById('planList');
  const note = document.getElementById('noPlansNote');
  list.innerHTML = '';

  if (data.plans.length === 0) {
    note.style.display = 'block';
    return;
  }
  note.style.display = 'none';

  data.plans.forEach((plan) => {
    const li = document.createElement('li');
    li.dataset.id = plan.id;
    if (plan.id === selectId) li.classList.add('active');
    const date = new Date(plan.created_at).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
    });
    li.innerHTML = `<div class="plan-title">${escapeHtml(plan.title)}</div><div class="plan-date">${date}</div>`;
    li.addEventListener('click', () => selectPlan(plan.id));
    list.appendChild(li);
  });
}

// Prevents user-entered text (plan titles, task names, notes) from being
// interpreted as HTML when inserted via innerHTML — basic XSS protection
// on the client side.
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ---------------------------------------------------------------------------
// 3. New plan form — sends the raw task text to POST /api/plans, which
// calls Gemini server-side and returns the plan with its generated items
// already saved. This is the one action that can take a few seconds
// (waiting on the AI), hence the spinner + disabled button.
// ---------------------------------------------------------------------------
document.getElementById('newPlanForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msgEl = document.getElementById('newPlanMsg');
  const btn = document.getElementById('generateBtn');
  msgEl.className = 'form-msg';

  const title = document.getElementById('planTitle').value.trim();
  const raw_input = document.getElementById('rawInput').value.trim();
  if (!raw_input) return;

  btn.disabled = true;
  const originalText = btn.textContent;
  btn.innerHTML = '<span class="spinner"></span> Thinking through your day…';

  try {
    const data = await api('/api/plans', {
      method: 'POST',
      body: JSON.stringify({ title, raw_input })
    });
    document.getElementById('planTitle').value = '';
    document.getElementById('rawInput').value = '';
    await loadPlans(data.plan.id);   // refresh the list, highlighting the new plan
    renderSchedule(data.plan);        // show its generated schedule immediately
    currentPlanId = data.plan.id;
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.className = 'form-msg error';
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
});

// ---------------------------------------------------------------------------
// Selecting an existing plan from the list — fetches its full detail
// (including items) and renders it on the right.
// ---------------------------------------------------------------------------
async function selectPlan(planId) {
  currentPlanId = planId;
  document.querySelectorAll('.plan-list li').forEach((li) => {
    li.classList.toggle('active', Number(li.dataset.id) === planId);
  });
  try {
    const data = await api(`/api/plans/${planId}`);
    renderSchedule(data.plan);
  } catch (err) {
    document.getElementById('scheduleBody').innerHTML = `<div class="schedule-empty">${escapeHtml(err.message)}</div>`;
  }
}

document.getElementById('deletePlanBtn').addEventListener('click', async () => {
  if (!currentPlanId) return;
  if (!confirm('Delete this plan and all of its scheduled items?')) return;
  await api(`/api/plans/${currentPlanId}`, { method: 'DELETE' });
  currentPlanId = null;
  document.getElementById('scheduleTitle').textContent = 'Select a plan';
  document.getElementById('deletePlanBtn').style.display = 'none';
  document.getElementById('scheduleBody').innerHTML = '<div class="schedule-empty">Your schedule will show up here once you generate or select a plan.</div>';
  await loadPlans(null);
});

// ---------------------------------------------------------------------------
// 4. Schedule rendering — groups the plan's items by day_label (so a
// multi-day plan shows "Today", "Tomorrow", etc. as separate sections),
// then renders one row per item within each group.
// ---------------------------------------------------------------------------
function renderSchedule(plan) {
  document.getElementById('scheduleTitle').textContent = plan.title;
  document.getElementById('deletePlanBtn').style.display = 'inline-flex';

  const body = document.getElementById('scheduleBody');
  if (!plan.items || plan.items.length === 0) {
    body.innerHTML = '<div class="schedule-empty">No items in this plan.</div>';
    return;
  }

  // Group by day_label, preserving first-seen order (a Map keeps insertion order)
  const groups = new Map();
  plan.items.forEach((item) => {
    if (!groups.has(item.day_label)) groups.set(item.day_label, []);
    groups.get(item.day_label).push(item);
  });

  body.innerHTML = '';
    groups.forEach((items, dayLabel) => {
      const section = document.createElement('div');
      section.className = 'schedule-day';
      section.innerHTML = `<h3>${escapeHtml(dayLabel)}</h3>`;
      section.appendChild(renderTimeline(items));
      items.forEach((item) => section.appendChild(renderItemRow(item)));
      body.appendChild(section);
    });
  }

  // Converts "HH:MM" into minutes since midnight, for positioning math below.
  function timeToMinutes(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  function minutesToLabel(mins) {
    const h = Math.floor(mins / 60) % 24;
    const ampm = h < 12 ? 'am' : 'pm';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}${ampm}`;
  }

  // Builds one horizontal timeline for a day's worth of items — same visual
  // language as the homepage's decorative .tempo-bar, but every block here
  // corresponds to a real item, positioned/sized by its actual start_time and
  // end_time, and color-coded by priority (dimmed to gray once marked done).
  function renderTimeline(items) {
    const wrap = document.createElement('div');

    // Determine the visible time range: earliest start to latest end across
    // this day's items, padded by 30 minutes on each side so blocks don't
    // touch the very edges. Falls back to a sensible default if items are
    // missing valid times (shouldn't happen given server-side validation,
    // but keeps this purely-visual feature from ever throwing).
    const starts = items.map((it) => timeToMinutes(it.start_time));
    const ends = items.map((it) => timeToMinutes(it.end_time));
    const rangeStart = Math.max(0, Math.min(...starts) - 30);
    const rangeEnd = Math.min(24 * 60, Math.max(...ends) + 30);
    const rangeSpan = Math.max(rangeEnd - rangeStart, 60); // avoid divide-by-zero on a single short item

    const timeline = document.createElement('div');
    timeline.className = 'timeline';

    const track = document.createElement('div');
    track.className = 'timeline-track';

    items.forEach((item) => {
      const startMin = timeToMinutes(item.start_time);
      const endMin = Math.max(timeToMinutes(item.end_time), startMin + 10); // floor so very short tasks stay visible
      const leftPct = ((startMin - rangeStart) / rangeSpan) * 100;
      const widthPct = Math.max(((endMin - startMin) / rangeSpan) * 100, 2); // minimum width for visibility

      const block = document.createElement('div');
      const priorityClass = item.is_done ? 'done-bg' : `priority-${item.priority}-bg`;
      block.className = `timeline-block ${priorityClass}`;
      block.style.left = `${leftPct}%`;
      block.style.width = `${widthPct}%`;
      block.title = `${item.start_time}–${item.end_time} · ${item.task}`;
      track.appendChild(block);
    });

    timeline.appendChild(track);
    wrap.appendChild(timeline);

    const labels = document.createElement('div');
    labels.className = 'timeline-labels';
    // Show 5 evenly-spaced time labels across the visible range
    for (let i = 0; i <= 4; i++) {
      const mins = rangeStart + (rangeSpan * i) / 4;
      const span = document.createElement('span');
      span.textContent = minutesToLabel(mins);
      labels.appendChild(span);
    }
    wrap.appendChild(labels);

    return wrap;
  }

// Builds one schedule row: time, task text + priority tag + notes, and the
// three action buttons (done/edit/delete).
function renderItemRow(item) {
  const row = document.createElement('div');
  row.className = 'item-row';
  row.dataset.id = item.id;

  const time = document.createElement('div');
  time.className = 'item-time';
  time.textContent = `${item.start_time}–${item.end_time}`;

  const main = document.createElement('div');
  main.className = 'item-main' + (item.is_done ? ' done' : '');
  main.innerHTML = `
    <div class="item-task">${escapeHtml(item.task)}<span class="priority-tag priority-${item.priority}">${item.priority}</span></div>
    ${item.notes ? `<p class="item-notes">${escapeHtml(item.notes)}</p>` : ''}
  `;

  const actions = document.createElement('div');
  actions.className = 'item-actions';

  const doneBtn = document.createElement('button');
  doneBtn.className = 'icon-btn';
  doneBtn.title = item.is_done ? 'Mark as not done' : 'Mark as done';
  doneBtn.textContent = item.is_done ? '↺' : '✓';
  doneBtn.addEventListener('click', () => toggleDone(item));

  const editBtn = document.createElement('button');
  editBtn.className = 'icon-btn';
  editBtn.title = 'Edit';
  editBtn.textContent = '✎';
  editBtn.addEventListener('click', () => editItem(item, row));

  const delBtn = document.createElement('button');
  delBtn.className = 'icon-btn';
  delBtn.title = 'Delete';
  delBtn.textContent = '✕';
  delBtn.addEventListener('click', () => deleteItem(item));

  actions.append(doneBtn, editBtn, delBtn);
  row.append(time, main, actions);
  return row;
}

// ---------------------------------------------------------------------------
// 5. Item actions — each of these calls the API, then simply re-fetches
// and re-renders the whole plan rather than trying to patch the DOM
// piecemeal. Simpler to reason about, and fast enough at this data size.
// ---------------------------------------------------------------------------
async function toggleDone(item) {
  await api(`/api/plans/${currentPlanId}/items/${item.id}`, {
    method: 'PUT',
    body: JSON.stringify({ is_done: !item.is_done })
  });
  const data = await api(`/api/plans/${currentPlanId}`);
  renderSchedule(data.plan);
}

async function deleteItem(item) {
  if (!confirm('Delete this schedule item?')) return;
  await api(`/api/plans/${currentPlanId}/items/${item.id}`, { method: 'DELETE' });
  const data = await api(`/api/plans/${currentPlanId}`);
  renderSchedule(data.plan);
}

// Replaces a schedule row with an inline edit form (time inputs, task text,
// priority dropdown). Saving PUTs the changes and re-renders; cancelling
// just re-renders without saving.
function editItem(item, row) {
  row.innerHTML = '';
  const form = document.createElement('form');
  form.style.cssText = 'grid-column: 1 / -1; display:grid; grid-template-columns: 90px 90px 1fr 110px auto; gap:8px; align-items:center; width:100%;';
  form.innerHTML = `
    <input type="time" value="${item.start_time}" name="start_time" required>
    <input type="time" value="${item.end_time}" name="end_time" required>
    <input type="text" value="${escapeHtml(item.task)}" name="task" required maxlength="255">
    <select name="priority">
      <option value="low" ${item.priority === 'low' ? 'selected' : ''}>Low</option>
      <option value="medium" ${item.priority === 'medium' ? 'selected' : ''}>Medium</option>
      <option value="high" ${item.priority === 'high' ? 'selected' : ''}>High</option>
    </select>
    <div style="display:flex; gap:6px;">
      <button type="submit" class="icon-btn" title="Save">✓</button>
      <button type="button" class="icon-btn" title="Cancel">✕</button>
    </div>
  `;
  form.querySelector('button[type="button"]').addEventListener('click', async () => {
    const data = await api(`/api/plans/${currentPlanId}`);
    renderSchedule(data.plan);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    await api(`/api/plans/${currentPlanId}/items/${item.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        start_time: fd.get('start_time'),
        end_time: fd.get('end_time'),
        task: fd.get('task').trim(),
        priority: fd.get('priority')
      })
    });
    const data = await api(`/api/plans/${currentPlanId}`);
    renderSchedule(data.plan);
  });
  row.appendChild(form);
}

// ---------------------------------------------------------------------------
// Init — runs once, immediately, when dashboard.html loads.
// ---------------------------------------------------------------------------
(async function init() {
  await checkAuth();
  await loadPlans(null);
})();
