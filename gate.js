/*
 * Save panel + run tracker — shared by both tool pages.
 *
 * The model: the tools are OPEN — no form up front. A visitor gets 2
 * free runs per tool. After their first completed run, a "Save your
 * numbers" panel appears: saving takes an email (name, phone, and the
 * ZIP they're shopping in are optional), stores the lead, and attaches
 * their runs to it. Once the 2 free runs are used up, the tool locks
 * (results freeze) until they save. Once an email is on file on this
 * device, the tool stays unlocked and later runs save to that email
 * automatically. The share checkbox is optional and never required;
 * only a checked box makes a lead sellable.
 */
(function () {
  'use strict';

  var EMAIL_KEY = 'whbLeadEmail';
  var ZIP_KEY = 'whbLeadZip';
  var NAME_KEY = 'whbLeadName';

  function stored(key) {
    try { return window.localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }
  function store(key, val) {
    try { window.localStorage.setItem(key, val); } catch (e) { /* private mode */ }
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /*
   * Run tracker + free-run counter. Tool pages call
   * WHBTrack.run(tool, inputs, results, countKey) after each
   * computation. Runs debounce (the calculators recompute on every
   * keystroke) and identical repeats are skipped. A run counts once,
   * when its numbers settle, keyed by countKey (the Analyzer passes
   * its inputs; Home Fit passes the address, so tweaking the numbers
   * on the same home is still the same use). With no email on file,
   * runs are held in memory and flushed the moment the visitor saves;
   * with an email on file, runs POST straight to /api/runs with the
   * email and ZIP attached. Past FREE_RUNS counted runs with no email
   * on file, the tool is locked: a 'whb:locked' event tells the page
   * to freeze, and saving fires 'whb:unlocked'. Fire-and-forget:
   * tracking never blocks or breaks the tool.
   */
  var FREE_RUNS = 2;
  var timers = {};
  var lastSent = {};
  var buffered = {};

  function runState(tool) {
    try {
      return JSON.parse(stored('whbRuns:' + tool) || '{"count":0,"lastKey":""}');
    } catch (e) { return { count: 0, lastKey: '' }; }
  }
  function saveRunState(tool, state) {
    store('whbRuns:' + tool, JSON.stringify(state));
  }
  function isLocked(tool) {
    if (stored(EMAIL_KEY)) return false;
    return runState(tool).count > FREE_RUNS;
  }

  function settleRun(tool, payload, countKey) {
    var email = stored(EMAIL_KEY);
    if (!email) {
      var state = runState(tool);
      if (countKey !== state.lastKey) {
        state.count += 1;
        state.lastKey = countKey;
        saveRunState(tool, state);
      }
      buffered[tool] = payload;
      if (state.count > FREE_RUNS) {
        document.dispatchEvent(new CustomEvent('whb:locked', { detail: { tool: tool } }));
      }
      return;
    }
    var hash = JSON.stringify(payload);
    if (lastSent[tool] === hash) return;
    lastSent[tool] = hash;
    fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tool: tool, email: email, zip: stored(ZIP_KEY),
        inputs: payload.inputs, results: payload.results
      })
    }).catch(function () { /* tracking is best-effort */ });
  }

  window.WHBTrack = {
    run: function (tool, inputs, results, countKey) {
      try {
        var payload = { inputs: inputs || {}, results: results || {} };
        var key = countKey || JSON.stringify(payload.inputs);
        if (timers[tool]) clearTimeout(timers[tool]);
        timers[tool] = setTimeout(function () { settleRun(tool, payload, key); }, 2500);
      } catch (e) { /* never let tracking break the tool */ }
    },
    locked: function (tool) { return isLocked(tool); },
    flush: function () {
      Object.keys(buffered).forEach(function (tool) {
        var payload = buffered[tool];
        delete buffered[tool];
        settleRun(tool, payload, runState(tool).lastKey);
      });
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    // Point every Privacy Policy link at the configured URL.
    fetch('/api/config')
      .then(function (r) { return r.json(); })
      .then(function (cfg) {
        if (cfg && cfg.privacyPolicyUrl) {
          document.querySelectorAll('a.privacy-link').forEach(function (a) {
            a.setAttribute('href', cfg.privacyPolicyUrl);
          });
        }
      })
      .catch(function () { /* default hrefs in the HTML stand */ });

    var panel = document.getElementById('savebar');
    var form = document.getElementById('save-form');
    var done = document.getElementById('save-done');
    var error = document.getElementById('save-error');
    var lockNote = document.getElementById('save-locked-note');
    var pageTool = document.body.getAttribute('data-tool') || '';
    if (!panel || !form) return;

    function showLocked() {
      panel.classList.remove('hidden');
      if (lockNote) lockNote.classList.remove('hidden');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    document.addEventListener('whb:locked', function (ev) {
      if (ev.detail && ev.detail.tool === pageTool) showLocked();
    });
    // Returning visitor who already used up the free runs on this tool.
    if (pageTool && window.WHBTrack.locked(pageTool)) showLocked();

    function showSaved() {
      form.classList.add('hidden');
      if (done) {
        done.classList.remove('hidden');
        done.innerHTML = 'Saved — your numbers are on file under <strong>' +
          esc(stored(EMAIL_KEY)) + '</strong>. Run the tools any time; new runs save there too.';
      }
    }

    // The panel appears after the first completed run on this page —
    // unless this device already has an email on file, in which case
    // runs save silently and the panel never appears.
    document.addEventListener('whb:first-run', function () {
      if (stored(EMAIL_KEY)) return; // already saved here: runs save silently
      panel.classList.remove('hidden');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var email = document.getElementById('save-email').value.trim();
      var firstName = document.getElementById('save-first').value.trim();
      var phone = document.getElementById('save-phone').value.trim();
      var zipEl = document.getElementById('save-zip');
      var zip = zipEl ? zipEl.value.trim() : '';
      var share = document.getElementById('save-share').checked;
      error.style.display = 'none';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        error.textContent = 'Please add a valid email — that\'s all it takes to save your numbers.';
        error.style.display = 'block';
        return;
      }
      var submitBtn = form.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving…';
      fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: firstName,
          email: email,
          phone: phone,
          zip: zip,
          shareOptIn: share,
          sourceTool: document.body.getAttribute('data-tool') || ''
        })
      })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (result) {
          if (!result.ok) throw new Error('lead rejected');
          store(EMAIL_KEY, email);
          store(ZIP_KEY, zip);
          store(NAME_KEY, firstName);
          window.WHBTrack.flush();
          if (lockNote) lockNote.classList.add('hidden');
          document.dispatchEvent(new CustomEvent('whb:unlocked', { detail: { tool: pageTool } }));
          showSaved();
        })
        .catch(function () {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Save my numbers';
          error.textContent = 'Something went wrong saving that — please try again.';
          error.style.display = 'block';
        });
    });
  });
})();
