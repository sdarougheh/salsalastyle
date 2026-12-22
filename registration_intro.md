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

<script src="https://www.google.com/recaptcha/api.js?render=6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4"></script>

<div class="registration-container">
    <div class="signup-summary">
        <h2>{{ ev.title }}</h2>
        <ul>
            <li>{{ ev.date | date: "%A %-d %B %Y" }}, {{ ev.start }}–{{ ev.end }}</li>
            <li>{{ ev.location }}</li>
            <li class="signup-price">{{ ev.price_line }}</li>
        </ul>
    </div>

    <p class="signup-closed" id="closedNote" hidden>
        This evening has already taken place. Our <a href="/beginner/">beginners course</a> is the next way to start.
    </p>

    <div id="errorMessage" class="error">
        Something went wrong. Please try again.
    </div>

    <form id="registrationForm" data-event-date="{{ ev.date | date: '%Y-%m-%d' }}">
        <p class="pair-intro">
            For complete beginners: <strong>no experience needed, no partner needed</strong>.
            Just your name and email (plus a few details if you're under 30).
        </p>

        <div class="form-group">
            <label for="name">Full Name *</label>
            <input type="text" id="name" name="name" autocomplete="name" required>
        </div>

        <div class="form-group checkbox-group">
            <label>
                <input type="checkbox" id="young" name="young">
                I am under 30 years old.
            </label>
        </div>

        <!-- Same under-30 block as registration_workshop.md: shown, and
             required, only when the box is ticked. -->
        <div id="youngDetails" class="young-details" hidden>
            <p class="role-notice">
                Danish VAT rules exempt dance teaching for participants under 30. To apply that
                exemption we need to document your birthday and current living address.
            </p>

            <div class="form-group">
                <label for="dob">Date of birth *</label>
                <input type="date" id="dob" name="dob" min="1900-01-01" autocomplete="bday">
            </div>

            <div class="form-group">
                <label for="street">Street and number *</label>
                <input type="text" id="street" name="street" autocomplete="street-address">
            </div>

            <div class="form-group field-row">
                <div>
                    <label for="postcode">Postcode *</label>
                    <input type="text" id="postcode" name="postcode" inputmode="numeric" autocomplete="postal-code">
                </div>
                <div>
                    <label for="city">City *</label>
                    <input type="text" id="city" name="city" autocomplete="address-level2">
                </div>
            </div>
        </div>

        <div class="form-group">
            <label for="email">Email *</label>
            <input type="email" id="email" name="email" autocomplete="email" required>
        </div>

        <div class="form-group">
            <label for="comments">Comments or questions</label>
            <textarea id="comments" name="comments"></textarea>
        </div>

        <p>Coming with a friend? Each of you signs up with your own name and email.</p>
        <p>You pay by MobilePay right after signing up. By signing up, you accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>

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
    const BUTTON_TEXT = 'Sign up · 50 DKK';

    const form = document.getElementById('registrationForm');
    const submitBtn = document.getElementById('submitBtn');
    const errorMessage = document.getElementById('errorMessage');

    // The site is only rebuilt on push, so check the date in the browser:
    // once the evening is over the form goes away.
    const d = new Date();
    const today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (form.getAttribute('data-event-date') < today) {
        form.hidden = true;
        document.getElementById('closedNote').hidden = false;
        return;
    }

    // Under-30 details: visible and required only while the box is ticked,
    // cleared when unticked (see registration_workshop.md).
    const dobField = document.getElementById('dob');
    dobField.max = today;
    const youngBox = document.getElementById('young');
    const youngDetails = document.getElementById('youngDetails');
    const youngFields = ['dob', 'street', 'postcode', 'city'].map(function (id) {
        return document.getElementById(id);
    });
    function syncYoungDetails() {
        const wanted = youngBox.checked;
        youngDetails.hidden = !wanted;
        youngFields.forEach(function (field) {
            field.required = wanted;
            if (!wanted) field.value = '';
        });
    }
    youngBox.addEventListener('change', syncYoungDetails);
    syncYoungDetails();

    function fail(error) {
        console.error('Error:', error);
        errorMessage.style.display = 'block';
        submitBtn.disabled = false;
        submitBtn.textContent = BUTTON_TEXT;
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        errorMessage.style.display = 'none';
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';

        grecaptcha.ready(function () {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function (token) {
                const formData = {
                    form: 'workshop',
                    name: document.getElementById('name').value,
                    young: youngBox.checked ? 'Yes' : 'No',
                    email: document.getElementById('email').value,
                    classes: [EVENT_CLASS],
                    role: '',
                    comments: document.getElementById('comments').value,
                    dob: dobField.value,
                    street: document.getElementById('street').value,
                    postcode: document.getElementById('postcode').value,
                    city: document.getElementById('city').value,
                    referral: window.SLSReferral || '',
                    recaptchaToken: token
                };

                // Submit without Content-Type to avoid CORS preflight
                fetch(SCRIPT_URL, { method: 'POST', body: JSON.stringify(formData) })
                .then(function (response) { return response.text(); })
                .then(function (text) {
                    const data = JSON.parse(text);
                    if (data.result !== 'success') throw new Error(data.error || 'Submission failed');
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
