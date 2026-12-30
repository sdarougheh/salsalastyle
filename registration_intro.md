---
layout: page
title: "Sign up"
seo_title: "Salsa LA-Style · Sign up for Introduction to Salsa"
lede: "Sign up for Introduction to Salsa in Copenhagen: two hours for complete beginners, 50 DKK, no partner needed."
---

{%- comment -%}
A sign-up form for one event only: the event named by `ref` below. It posts
to the same endpoint as the workshop form (form: 'workshop'), with the event's
title as the class, so the backend prices it from its own course table.
Deliberately not asked: the dancing role (jargon a first-timer does not have;
we sort it out in class). The under-30 box is asked even though the price is
the same for everyone: under-30 teaching is VAT-exempt and outside the 50,000 kr
VAT threshold only with a documented date of birth and address, so the box
opens the same fields as the workshop form.
{%- endcomment -%}
{%- assign ev = site.events | where: "ref", "intro-to-salsa-2026-12-30" | first -%}

{% include event_over.html %}
<script src="https://www.google.com/recaptcha/api.js?render=6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4"></script>

<div class="registration-container">
    <div class="signup-summary">
        <h2>{% if ev.sold_out %}SOLD OUT - {% endif %}{{ ev.title }}</h2>
        <ul>
            <li>{{ ev.date | date: "%A %-d %B %Y" }}, {{ ev.start }}–{{ ev.end }}</li>
            <li>{{ ev.location }}</li>
            <li class="signup-price">{{ ev.price_line }}</li>
            <li class="spots-left" id="spotsLeft" hidden></li>
        </ul>
    </div>

    <p class="signup-closed" id="closedNote" hidden>
        This evening has already taken place. Our <a href="/beginner/">beginners course</a> is the next way to start.
    </p>

    <p class="signup-closed" id="soldOutNote" hidden>
        <strong>This evening is sold out.</strong> There are no places left, and the waiting list is closed.
        Our <a href="/beginner/">beginners course</a> is the next way to start.
    </p>

    <p class="signup-closed" id="fullNote" hidden>
        <strong>This evening is fully booked.</strong> Join the waiting list below: it's free, and you don't pay yet.
        If a spot opens up, we'll email you. Or start with our <a href="/beginner/">beginners course</a>.
    </p>

    <div id="errorMessage" class="error">
        Something went wrong. Please try again.
    </div>

    <form id="registrationForm" data-event-date="{{ ev.date | date: '%Y-%m-%d' }}" data-event-end="{{ ev.end }}">
        <p class="pair-intro">
            For complete beginners: <strong>no experience needed, no partner needed</strong>.
            Just your name and email (plus a few details if you're under 30).
        </p>

        {% include person_fields.html %}

        <div class="form-group">
            <label for="comments">Comments or questions</label>
            <textarea id="comments" name="comments"></textarea>
        </div>

        <p>Coming with a friend? Each of you signs up with your own name and email.</p>
        <p><span id="payText">You pay by MobilePay right after signing up.</span> By signing up, you accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>

        <button type="submit" id="submitBtn">Sign up · 50 DKK</button>
    </form>

    <div class="back-link">
        <a href="{{ ev.url }}">← Back to the event</a>
    </div>
</div>

<script>
document.addEventListener('DOMContentLoaded', function () {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};
    const EVENT_CLASS = {{ ev.title | jsonify }};

    const form = document.getElementById('registrationForm');
    const submitBtn = document.getElementById('submitBtn');
    const errorMessage = document.getElementById('errorMessage');

    // The site is only rebuilt on push, so check the date in the browser:
    // once the evening is over the form goes away.
    if (SLSEventOver(form.getAttribute('data-event-date'), form.getAttribute('data-event-end'))) {
        form.hidden = true;
        document.getElementById('closedNote').hidden = false;
        return;
    }

    // Sold out with no waiting list (`sold_out` on the event, or the backend
    // says so): no form at all.
    function soldOut() {
        form.hidden = true;
        document.getElementById('fullNote').hidden = true;
        document.getElementById('spotsLeft').hidden = true;
        document.querySelector('.signup-price').hidden = true;
        document.getElementById('soldOutNote').hidden = false;
    }
    if ({{ ev.sold_out | default: false | jsonify }}) { soldOut(); return; }

    // Fully booked: the same form then puts them on the waiting list.
    let waiting = false;
    function setWaiting(on) {
        waiting = on;
        document.getElementById('fullNote').hidden = !on;
        document.querySelector('.signup-price').hidden = on;
        document.getElementById('payText').textContent = on ? 'Nothing to pay now.' : 'You pay by MobilePay right after signing up.';
        submitBtn.textContent = on ? 'Join the waiting list' : 'Sign up · 50 DKK';
    }

    // Fully booked, or nearly? Say so before they fill it in. The backend refuses a sign-up
    // beyond the limit anyway, so if this check fails the form just stays.
    fetch({{ site.registration_endpoint | jsonify }}.replace(/\/v1\/registrations$/, '/v1/full'))
        .then(r => r.ok ? r.json() : { full: [] })
        .then(d => {
            const left = d.left && d.left[EVENT_CLASS];
            if (left) {
                const note = document.getElementById('spotsLeft');
                note.textContent = 'Only ' + left + (left === 1 ? ' spot' : ' spots') + ' left';
                note.hidden = false;
            }
            if (!d.full.includes(EVENT_CLASS)) return;
            if ((d.waitlist || []).includes(EVENT_CLASS)) setWaiting(true); else soldOut();
        }).catch(() => {});

    function fail(error) {
        console.error('Error:', error);
        errorMessage.textContent = error && error.show ? error.show : 'Something went wrong. Please try again.';
        errorMessage.style.display = 'block';
        errorMessage.scrollIntoView({ block: 'center' });
        submitBtn.disabled = false;
        setWaiting(waiting);
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        errorMessage.style.display = 'none';
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';

        grecaptcha.ready(function () {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function (token) {
                const person = SLSSignup.fields();
                const formData = {
                    form: 'workshop',
                    ...person,
                    classes: [EVENT_CLASS],
                    waitlist: waiting ? [EVENT_CLASS] : [],
                    role: '',
                    comments: document.getElementById('comments').value,
                    referral: window.SLSReferral || '',
                    recaptchaToken: token
                };

                // Submit without Content-Type to avoid CORS preflight
                fetch(SCRIPT_URL, { method: 'POST', body: JSON.stringify(formData) })
                .then(function (response) { return response.text(); })
                .then(function (text) {
                    const data = JSON.parse(text);
                    if (data.code === 'full' && data.noWaitlist) { soldOut(); throw { show: 'Sorry, this evening is sold out.' }; }
                    if (data.code === 'full') {
                        // Taken while they were filling in the form.
                        document.getElementById('spotsLeft').hidden = true;
                        setWaiting(true);
                        throw { show: 'Sorry, the last spot was just taken. You can join the waiting list instead: press the button again.' };
                    }
                    if (data.code === 'spot_open') setWaiting(false);
                    if (data.result !== 'success') throw { show: SLSSignup.failed(data) };
                    SLSSignup.done();
                    // Not a sign-up yet, so no conversion is counted.
                    if ((data.waitlist || []).length) { window.location.href = 'waitlist.html'; return; }
                    // Analytics on confirmed success (non-PII only).
                    try {
                        window.dataLayer = window.dataLayer || [];
                        window.dataLayer.push({
                            event: 'registration_workshop_submit',
                            classes: [EVENT_CLASS],
                            referral: window.SLSReferral || ''
                        });
                        if (window.gtag) window.gtag('event', 'sign_up', { method: 'intro_to_salsa' });
                    } catch (err) { /* analytics must not block the redirect */ }
                    const next = new URLSearchParams();
                    if (typeof data.amount === 'number') next.set('amount', data.amount);
                    window.location.href = 'success_workshop.html' + (next.toString() ? '?' + next.toString() : '');
                })
                .catch(fail);
            }).catch(fail);
        });
    });
});
</script>
