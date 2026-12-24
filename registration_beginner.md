---
layout: page
title: "Register for the beginner classes"
seo_title: "Salsa LA-Style · Register for the beginner classes"
lede: "Register for our Copenhagen beginners salsa class — no experience and no partner needed."
---

{%- assign fd = site.friend_discount -%}
{%- assign keep = 100 | minus: fd.percent -%}
{%- assign per_person = fd.base | times: keep | divided_by: 100 -%}
{%- assign per_person_young = fd.base_young | times: keep | divided_by: 100 -%}
{%- assign taught = site.season.weeks | minus: site.season.exdates.size -%}
{%- assign single = site.data.pricing | where_exp: "p", "p.pkg contains 'Single'" | first -%}

<script>
document.addEventListener('DOMContentLoaded', function() {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};

    // This form only ever registers one class, so there is nothing to choose.
    // The value must match what the sheet already uses for the beginners class.
    const BEGINNER_CLASS = {{ fd.class | jsonify }};

    // Dancing role is deliberately not asked here. It is jargon a first-timer
    // does not have, on a page that promises no experience is needed, and we
    // sort roles out in class anyway. The field is still sent so the payload
    // shape matches the normal registration form and the sheet stays aligned.
    const ROLE = '';

    // The under-30 box is both a price claim and a tax-documentation trigger:
    // SKAT requires a full name, address and date of birth to evidence the
    // exemption, so those fields appear exactly when the box is ticked. They
    // are required while visible and cleared when hidden, so an untick never
    // leaves behind a date of birth someone typed and then thought better of
    // - and a hidden field is never `required`, which browsers refuse to
    // validate because they cannot focus it.
    // A date input always hands back YYYY-MM-DD in `.value`, whatever the
    // browser shows the person (dd/mm/yyyy here, mm/dd/yyyy for an American
    // visitor), so what we post is never ambiguous. The cap is set here rather
    // than in the markup so it is today's date, not the date of the last build.
    const dobField = document.getElementById('dob');
    dobField.max = new Date().toISOString().slice(0, 10);

    const youngBox = document.getElementById('young');
    const youngDetails = document.getElementById('youngDetails');
    const youngFields = ['dob', 'street', 'postcode', 'city'].map(function(id) {
        return document.getElementById(id);
    });

    function syncYoungDetails() {
        const wanted = youngBox.checked;
        youngDetails.hidden = !wanted;
        youngFields.forEach(function(field) {
            field.required = wanted;
            if (!wanted) field.value = '';
        });
    }

    youngBox.addEventListener('change', syncYoungDetails);
    syncYoungDetails();

    document.getElementById('registrationForm').addEventListener('submit', function(e) {
        e.preventDefault();

        const submitBtn = document.getElementById('submitBtn');
        const errorMessage = document.getElementById('errorMessage');

        errorMessage.style.display = 'none';

        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';

        grecaptcha.ready(function() {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function(token) {

                const formData = {
                    form: 'beginner',
                    name: document.getElementById('name').value,
                    young: document.getElementById('young').checked ? 'Yes' : 'No',
                    email: document.getElementById('email').value,
                    classes: [BEGINNER_CLASS],
                    role: ROLE,
                    comments: document.getElementById('comments').value,
                    referral: window.SLSReferral || '',
                    invite: (document.getElementById('invite').value || '').trim().toUpperCase(),
                    offer: window.SLSOfferValid || '',
                    dob: document.getElementById('dob').value,
                    street: document.getElementById('street').value,
                    postcode: document.getElementById('postcode').value,
                    city: document.getElementById('city').value,
                    recaptchaToken: token
                };

                // Submit without Content-Type to avoid CORS preflight
                fetch(SCRIPT_URL, {
                    method: 'POST',
                    body: JSON.stringify(formData)
                })
                .then(response => response.text())
                .then(text => {
                    const data = JSON.parse(text);
                    if (data.result === 'success') {
                        if (data.offer) { try { localStorage.removeItem('sls_offer'); } catch (e) {} }
                        // Fire analytics events on confirmed success (non-PII only).
                        try {
                            window.dataLayer = window.dataLayer || [];
                            window.dataLayer.push({
                                event: 'registration_submit',
                                registration_type: 'beginner',
                                classes: [BEGINNER_CLASS],
                                participants: 1,
                                young_student: document.getElementById('young').checked,
                                referral: window.SLSReferral || ''
                            });
                            if (window.gtag) window.gtag('event', 'sign_up', {
                                method: 'class_beginner',
                                referral: window.SLSReferral || ''
                            });
                        } catch (e) { /* analytics push must not block redirect */ }
                        // The total due, as computed by the server, for the success page.
                        const next = new URLSearchParams();
                        if (typeof data.amount === 'number') next.set('amount', data.amount);
                        if (data.payNow) next.set('pay', 'now');   // Beginners only: pay straight away
                        if (data.exVat) next.set('exvat', '1');    // 30+ paying before VAT starts
                        window.location.href = 'success.html' + (next.toString() ? '?' + next.toString() : '');
                    } else {
                        // A message meant for the person (e.g. an offer link used
                        // with another email address) is shown as it is.
                        const err = new Error(data.error || 'Submission failed');
                        err.show = !!data.error && data.error !== 'Internal error';
                        throw err;
                    }
                })
                .catch(function(error) {
                    console.error('Full error:', error);
                    errorMessage.textContent = error && error.show ? error.message : 'Something went wrong. Please try again.';
                    errorMessage.style.display = 'block';
                    submitBtn.disabled = false;
                    submitBtn.textContent = 'Register for the beginners class';
                });

            }).catch(function(error) {
                errorMessage.style.display = 'block';
                console.error('Error:', error);
                submitBtn.disabled = false;
                submitBtn.textContent = 'Register for the beginners class';
            });
        });
    });
});
    // Offers: someone who came through a personal offer link (see
    // referral.js) sees the offer and their price here. The token is sent only
    // once the backend has said it is valid; the backend checks it again and
    // decides the price.
    document.addEventListener('DOMContentLoaded', function () {
        if (!window.SLSOffer) return;
        var base = {{ site.registration_endpoint | jsonify }}.replace(/\/v1\/registrations$/, '/v1/offer/');
        fetch(base + encodeURIComponent(window.SLSOffer))
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (!d.valid) return;
                window.SLSOfferValid = window.SLSOffer;
                var keep = (100 - d.percent) / 100;
                var box = document.getElementById('offerNote');
                box.querySelector('[data-offer-title]').textContent = 'Hi ' + d.firstName + '! ' + d.percent + '% off for you';
                box.querySelector('[data-offer-text]').textContent = (d.headline ? d.headline + ' ' : '') +
                    'Please sign up with the same email address you used for your current course.';
                box.hidden = false;
                // An offer does not combine with With a Friend.
                var friendNote = document.getElementById('friendNote');
                if (friendNote) friendNote.hidden = true;
                // The prices on the page read like "600 DKK": change just the number.
                ['priceYoung', 'priceRegular'].forEach(function (id) {
                    var el = document.getElementById(id);
                    el.textContent = el.textContent.replace(/\d+/, function (n) { return Math.round(n * keep); });
                });
                document.getElementById('priceLabel').textContent = 'Your price (' + d.percent + '% off) for the {{ taught }}-week course';
            })
            .catch(function () { /* no offer shown; normal price */ });
    });

    // Refer a friend: fill in the code from the friend's link (see referral.js)
    // and say whose invite it is ("You were invited by NAME"). The backend only
    // ever tells us the inviter's first name.
    document.addEventListener('DOMContentLoaded', function () {
        var f = document.getElementById('invite');
        if (!f) return;
        var note = document.getElementById('inviteNote');
        var hint = document.getElementById('inviteHint');
        var base = {{ site.registration_endpoint | jsonify }}.replace(/\/v1\/registrations$/, '/v1/invite/');
        var asked = '';
        function check() {
            var code = (f.value || '').trim().toUpperCase();
            if (code === asked) return;
            asked = code;
            if (code.length !== 6) { note.hidden = true; hint.hidden = false; return; }
            fetch(base + encodeURIComponent(code))
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (code !== asked) return;
                    hint.hidden = true;
                    note.hidden = false;
                    if (d.valid) {
                        note.className = 'invite-note ok';
                        note.textContent = 'You were invited by ' + d.firstName + '! If this is your first course with us, you get ' +
                            d.discount + ' DKK off.';
                    } else {
                        note.className = 'invite-note bad';
                        note.textContent = "We don't recognise this code. Please check it, or leave the field empty.";
                    }
                })
                .catch(function () { note.hidden = true; hint.hidden = false; });
        }
        // No invite link, no code field.
        if (!window.SLSInvite) return;
        document.getElementById('inviteGroup').hidden = false;
        if (!f.value) f.value = window.SLSInvite;
        f.addEventListener('input', check);
        check();
    });
</script>

<script src="https://www.google.com/recaptcha/api.js?render=6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4"></script>

<div class="registration-container">
    <p class="pair-intro">
        For absolute first-timers — <strong>no experience needed, no partner needed</strong>.
        Just fill in your name and email below.
    </p>

    <div class="form-group">
        <label>Class</label>
        <div class="pair-class">
            Beginners — Thursdays 19:00–20:00 ({{ site.season.name }}, {{ site.season.thursday_dates }})
        </div>
    </div>

    <!-- Only shown to someone who came through a personal offer link. -->
    <div id="offerNote" class="invite-note ok" style="margin: 0 0 16px" hidden>
        <strong data-offer-title></strong><br>
        <span data-offer-text></span>
    </div>

    <div id="errorMessage" class="error">
        Something went wrong. Please try again.
    </div>

    <form id="registrationForm">
        <div class="form-group">
            <label for="name">Full Name *</label>
            <input type="text" id="name" name="name" required>
        </div>

        <div class="form-group">
            <label for="email">Email *</label>
            <input type="email" id="email" name="email" required>
        </div>

        <div class="form-group">
            <label>
                <input type="checkbox" id="young" name="young">
                I am under 30 years old. (for our tax reports)
            </label>
        </div>

        <!-- Under-30 details. Danish VAT rules exempt dance teaching for
             participants under 30, and SKAT requires a full name, address and
             date of birth to evidence the exemption - so these fields appear
             only for the people the exemption applies to, and only once they
             say so. The container deliberately carries no `display` rule of
             its own: that is what lets the plain `hidden` attribute hide it. -->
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

        <!-- Only shown to someone who came through a friend's invite link. -->
        <div class="form-group" id="inviteGroup" hidden>
            <label for="invite">Invited by a friend? Their code</label>
            <input type="text" id="invite" name="invite" maxlength="6" autocomplete="off"
                   style="text-transform:uppercase" placeholder="e.g. AB3CD4">
            <p class="hint" id="inviteHint">New to Salsa LA-Style? With a friend's code you get {{ site.referral.discount }} DKK off your first course.</p>
            <p class="invite-note" id="inviteNote" hidden></p>
        </div>

        <div class="form-group">
            <label for="comments">Comments or questions</label>
            <textarea id="comments" name="comments"></textarea>
        </div>

        <div class="pair-total">
            <span id="priceLabel">Price for the {{ taught }}-week course</span>
            <strong><span id="priceYoung">{{ single.student }}</span> under 30<span class="pair-total-alt"><span id="priceRegular">{{ single.regular }}</span> for 30+ (incl. VAT)</span></strong>
        </div>

        <p>By registering, you accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>

        <button type="submit" id="submitBtn">Register for the beginners class</button>
    </form>

    {% if fd.enabled %}
    <p class="pair-intro" id="friendNote" data-last-day="{{ fd.last_day }}">
        Coming with someone? Sign up together on the
        <a href="/registration_friend">with-a-friend form</a> and you each get
        {{ fd.percent }}% off: {{ per_person_young }} DKK instead of {{ fd.base_young }} under 30,
        {{ per_person }} DKK instead of {{ fd.base }} for 30+. Sign up by {{ fd.last_day_text }}.
    </p>
    <script>
      (function () {
        var el = document.getElementById('friendNote'), d = new Date();
        var today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        if (el.getAttribute('data-last-day') < today) el.hidden = true;
      })();
    </script>
    {% endif %}

    <div class="back-link">
        <a href="/beginner/">← Back to the beginners class</a>
    </div>
</div>
