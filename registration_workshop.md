---
layout: page
title: Workshop Registration
lede: "Sign up for our upcoming salsa workshops in Copenhagen."
---

<script>
document.addEventListener('DOMContentLoaded', function() {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};
    
    document.getElementById('registrationForm').addEventListener('submit', async function(e) {
        e.preventDefault();
        
        const submitBtn = document.getElementById('submitBtn');
        const errorMessage = document.getElementById('errorMessage');
        const classError = document.getElementById('classError');
        
        // Hide error messages
        errorMessage.style.display = 'none';
        classError.style.display = 'none';
        
        // Get selected classes
        const classCheckboxes = document.querySelectorAll('input[name="class"]:checked');
        const selectedClasses = Array.from(classCheckboxes).map(cb => cb.value);
        
        // Validate at least one class selected
        if (selectedClasses.length === 0) {
            classError.style.display = 'block';
            return;
        }
        
        // Disable button
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';
        
        // Execute reCAPTCHA
        grecaptcha.ready(function() {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function(token) {
                
                // Get form data
                const person = SLSSignup.fields();
                const formData = {
                    form: 'workshop',
                    ...person,
                    classes: selectedClasses,
                    waitlist: Array.from(classCheckboxes).filter(cb => cb.dataset.waiting).map(cb => cb.value),
                    role: document.getElementById('role').value,
                    comments: document.getElementById('comments').value,
                    recaptchaToken: token
                };
                
                // Submit without Content-Type to avoid CORS preflight
                fetch(SCRIPT_URL, {
                    method: 'POST',
                    body: JSON.stringify(formData)
                })
                .then(response => {
                    console.log('Response status:', response.status);
                    return response.text();
                })
                .then(text => {
                    console.log('Response text:', text);
                    const data = JSON.parse(text);
                    console.log('Parsed data:', data);
                    if (data.code === 'full') {
                        // Taken while they were filling in the form.
                        SLSWaiting(data.classes, true);
                        throw { show: 'Sorry, ' + data.classes.join(' and ') + ' just filled up. You can join the waiting list instead: submit again.' };
                    }
                    if (data.code === 'spot_open') SLSWaiting(data.classes, false);
                    if (data.result === 'success') {
                        SLSSignup.done();
                        const onWaitlist = data.waitlist || [];
                        // Only the waiting list: not a sign-up yet, so no conversion is counted.
                        if (onWaitlist.length === selectedClasses.length) { window.location.href = 'waitlist.html'; return; }
                        // Fire GTM event on confirmed success (non-PII payload only).
                        try {
                            window.dataLayer = window.dataLayer || [];
                            window.dataLayer.push({
                                event: 'registration_workshop_submit',
                                classes: selectedClasses,
                                role: document.getElementById('role').value,
                                young_student: person.young === 'Yes'
                            });
                        } catch (e) { /* analytics push must not block redirect */ }
                        // The total due, as computed by the server from its own
                        // price list (none for a workshop without a price yet).
                        const next = new URLSearchParams();
                        if (typeof data.amount === 'number') next.set('amount', data.amount);
                        if (onWaitlist.length) next.set('waitlist', '1');
                        window.location.href = 'success_workshop.html' + (next.toString() ? '?' + next.toString() : '');
                    } else {
                        throw { show: SLSSignup.failed(data) };
                    }
                })
                .catch(function(error) {
                    console.error('Full error:', error);
                    errorMessage.textContent = error && error.show ? error.show : 'Something went wrong. Please try again.';
                    errorMessage.style.display = 'block';
                    errorMessage.scrollIntoView({ block: 'center' });
                    submitBtn.disabled = false;
                    submitBtn.textContent = 'Submit Registration';
                });
                
            }).catch(function(error) {
                errorMessage.style.display = 'block';
                console.error('Error:', error);
                submitBtn.disabled = false;
                submitBtn.textContent = 'Submit Registration';
            });
        });
    });
});
</script>

<script src="https://www.google.com/recaptcha/api.js?render=6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4"></script>

<div class="registration-container">
    <div id="errorMessage" class="error">
        Something went wrong. Please try again.
    </div>
    
    <form id="registrationForm">
        {% include person_fields.html %}

        <div class="form-group">
            <label>Which classes? (select all that apply) *</label>
            <div class="checkbox-list">
  {%- assign NL = "
" -%}
  {%- assign today = site.time | date: "%Y-%m-%d" -%}
  {% assign workshops = site.events | where: "type", "workshop" | sort: "date" %}
  {% for workshop in workshops %}{%- assign wsdate = workshop.date | date: "%Y-%m-%d" -%}{% unless workshop.hidden %}{% if wsdate >= today %}
                {%- capture wsdesc -%}{{ workshop.calendar_description | default: workshop.lede }}{%- endcapture -%}
                {%- assign wsdesc = wsdesc | replace: NL, "[br]" -%}
                <div class="ws-option" data-ws-date="{{ wsdate }}"{% if workshop.signup_closes %} data-ws-closes="{{ workshop.signup_closes }}"{% endif %}>
                  <div class="ws-option-head">
                    <span class="ws-option-title">{{ workshop.title }} ({{ workshop.date | date: "%Y-%m-%d" }}){% if workshop.register_url %} — <a href="{{ workshop.url }}">details</a>{% endif %}</span>
                    <button type="button" class="cal-btn ws-cal" data-addcal aria-label="Add {{ workshop.title }} to calendar">
                      <span class="ws-cal-text">Add to calendar</span><span class="cal-emoji" role="img" aria-hidden="true">📅</span>
                    </button>
                    <script type="application/json" class="addcal-config">
                    {
                      "name": {{ workshop.calendar_title | default: workshop.title | jsonify }},
                      "description": {{ wsdesc | jsonify }},
                      "startDate": "{{ workshop.date | date: '%Y-%m-%d' }}",
                      "startTime": "{{ workshop.start }}",
                      "endDate": "{{ workshop.date | date: '%Y-%m-%d' }}",
                      "endTime": "{{ workshop.end }}",
                      "timeZone": "Europe/Copenhagen",
                      "location": {{ workshop.location | jsonify }}{% if workshop.ref %},
                      "icsFile": "{{ site.url }}/events/{{ workshop.ref }}.ics"{% endif %}
                    }
                    </script>
                  </div>
                  <div class="ws-option-choices">
                    {% if workshop.signup_options %}{% for opt in workshop.signup_options %}
                    <label><input type="checkbox" name="class" value="{{ opt.value }}"> <span class="ws-choice">{{ opt.label }}</span></label>
                    {% endfor %}{% else %}
                    <label><input type="checkbox" name="class" value="{{ workshop.title }}"> <span class="ws-choice">Sign me up</span></label>
                    {% endif %}
                  </div>
                </div>
  {% endif %}{% endunless %}{% endfor %}
            </div>
            <p class="ws-empty" hidden>No workshops are on the calendar right now. <a href="{{ '/events/' | relative_url }}">Subscribe to our events</a> and you'll hear about the next one automatically.</p>
            <div id="classError" class="field-error">Please select at least one class</div>
        </div>
        
        <div class="form-group">
            <label for="role">Dancing role *</label>
            <select id="role" name="role" required
                    oninvalid="this.setCustomValidity('Please select lead/follow')"
                    onchange="this.setCustomValidity('')">
                <option value="">-- Select a role --</option>
                <option value="Lead">Lead</option>
                <option value="Follow">Follow</option>
                <option value="Either">Either role</option>
            </select>
        </div>
        
        <div class="form-group">
            <label for="comments">Comments or questions</label>
            <textarea id="comments" name="comments"></textarea>
        </div>
        <p>By registering, you accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>
        
        <button type="submit" id="submitBtn">Submit Registration</button>
    </form>
    
    <div class="back-link">
        <a href="/#events">← Back to events</a>
    </div>
</div>

<script>
// Liquid filters past workshops out at build time, but the site is only
// rebuilt on push — so re-check against the visitor's own "today" here, the
// same way the homepage event cards do. Without this a workshop keeps showing
// up as bookable for every day between its date and the next deploy.
(function () {
  const d = new Date();
  const today = d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");

  const list = document.querySelector('.checkbox-list');
  if (!list) return;

  list.querySelectorAll('.ws-option[data-ws-date]').forEach(function (row) {
    if (row.getAttribute('data-ws-date') < today) row.remove();
    // `signup_closes` in the event's front matter (an ISO time with offset)
    // takes a workshop off the form before its date, e.g. to change its price.
    var closes = row.getAttribute('data-ws-closes');
    if (closes && Date.now() >= Date.parse(closes)) row.remove();
  });

  // A fully booked one can still be ticked: that joins its waiting list.
  window.SLSWaiting = function (classes, on) {
    list.querySelectorAll('input[name="class"]').forEach(function (box) {
      if (classes.indexOf(box.value) < 0) return;
      var text = box.parentNode.querySelector('.ws-choice');
      var spots = box.parentNode.querySelector('.spots-left');
      if (spots) spots.remove();
      if (!text.dataset.text) text.dataset.text = text.textContent;
      if (on) box.dataset.waiting = '1'; else delete box.dataset.waiting;
      text.textContent = on ? 'Fully booked. Put me on the waiting list (free, you pay nothing yet)' : text.dataset.text;
    });
  };

  // Nearly full ones say how many spots are left. The backend refuses a sign-up
  // beyond the limit anyway, so if this check fails nothing changes.
  fetch({{ site.registration_endpoint | jsonify }}.replace(/\/v1\/registrations$/, '/v1/full'))
    .then(function (r) { return r.ok ? r.json() : { full: [] }; })
    .then(function (d) {
      list.querySelectorAll('input[name="class"]').forEach(function (box) {
        var left = d.left && d.left[box.value];
        if (left) {
          var note = document.createElement('span');
          note.className = 'spots-left';
          note.textContent = 'Only ' + left + (left === 1 ? ' spot' : ' spots') + ' left';
          box.parentNode.appendChild(note);
        }
      });
      SLSWaiting(d.full, true);
    }).catch(function () {});

  if (!list.querySelector('.ws-option')) {
    const empty = document.querySelector('.ws-empty');
    if (empty) empty.hidden = false;
    const btn = document.getElementById('submitBtn');
    if (btn) btn.hidden = true;
  }
})();

(function () {
  document.querySelectorAll('.ws-option').forEach(function (row) {
    var btn = row.querySelector('[data-addcal]');
    var cfgEl = row.querySelector('.addcal-config');
    if (!btn || !cfgEl) return;
    var cfg = JSON.parse(cfgEl.textContent);
    btn.addEventListener('click', function () {
      if (window.SLSAddCal) window.SLSAddCal.open(cfg);
    });
  });
})();
</script>