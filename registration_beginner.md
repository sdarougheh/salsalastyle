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

{% include class_limits.html %}
<script>
document.addEventListener('DOMContentLoaded', function() {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};

    // This form only ever registers one class, so there is nothing to choose.
    // The value must match what the sheet already uses for the beginners class.
    const BEGINNER_CLASS = {{ fd.class | jsonify }};

    // Lead or follow is optional here (see beginner_role.html): "Not sure yet"
    // is preselected and sent as an empty role.
    function chosenRole() {
        const picked = document.querySelector('input[name="role"]:checked');
        return picked ? picked.value : '';
    }

    // Full: the form joins the waiting list instead (class_limits.html).
    function isWaiting() { return !!SLSLimits.note(BEGINNER_CLASS, chosenRole()); }
    function submitLabel() { return isWaiting() ? 'Join the waiting list' : 'Register for the beginners class'; }
    function syncWaiting() {
        SLSLimits.show(document.getElementById('waitNote'), SLSLimits.note(BEGINNER_CLASS, chosenRole()));
        const btn = document.getElementById('submitBtn');
        if (!btn.disabled) btn.textContent = submitLabel();
    }
    SLSLimits.onChange(syncWaiting);
    syncWaiting();

    document.getElementById('registrationForm').addEventListener('submit', function(e) {
        e.preventDefault();

        const submitBtn = document.getElementById('submitBtn');
        const errorMessage = document.getElementById('errorMessage');

        errorMessage.style.display = 'none';

        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';

        grecaptcha.ready(function() {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function(token) {

                const person = SLSSignup.fields();
                const formData = {
                    form: 'beginner',
                    ...person,
                    classes: [BEGINNER_CLASS],
                    role: chosenRole(),
                    waitlist: isWaiting() ? [BEGINNER_CLASS] : [],
                    comments: document.getElementById('comments').value,
                    referral: window.SLSReferral || '',
                    invite: (document.getElementById('invite').value || '').trim().toUpperCase(),
                    offer: window.SLSOfferValid || '',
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
                    if (data.code === 'full' || data.code === 'spot_open') {
                        // Changed while they were filling in the form.
                        return SLSLimits.refresh().then(function() { throw { show: SLSLimits.changed(data) }; });
                    }
                    if (data.result === 'success') {
                        SLSSignup.done();
                        if (data.offer) { try { localStorage.removeItem('sls_offer'); } catch (e) {} }
                        // Only the waiting list: not a sign-up yet, so no conversion is counted.
                        if ((data.waitlist || []).length) { window.location.href = 'waitlist.html?class=1'; return; }
                        // Fire analytics events on confirmed success (non-PII only).
                        try {
                            window.dataLayer = window.dataLayer || [];
                            window.dataLayer.push({
                                event: 'registration_submit',
                                registration_type: 'beginner',
                                classes: [BEGINNER_CLASS],
                                participants: 1,
                                young_student: person.young === 'Yes',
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
                        throw { show: SLSSignup.failed(data) };
                    }
                })
                .catch(function(error) {
                    console.error('Full error:', error);
                    errorMessage.textContent = error && error.show ? error.show : 'Something went wrong. Please try again.';
                    errorMessage.style.display = 'block';
                    errorMessage.scrollIntoView({ block: 'center' });
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitLabel();
                });

            }).catch(function(error) {
                errorMessage.style.display = 'block';
                console.error('Error:', error);
                submitBtn.disabled = false;
                submitBtn.textContent = submitLabel();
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

    <!-- Only shown while the class is full. -->
    <div id="waitNote" class="wait-note" role="status" hidden><strong></strong><span></span></div>

    <!-- Only shown to someone who came through a personal offer link. -->
    <div id="offerNote" class="invite-note ok" style="margin: 0 0 16px" hidden>
        <strong data-offer-title></strong><br>
        <span data-offer-text></span>
    </div>

    <div id="errorMessage" class="error">
        Something went wrong. Please try again.
    </div>

    <form id="registrationForm">
        {% include person_fields.html %}

        <div class="form-group">
            {% include beginner_role.html name="role" legend="Lead or follow?" %}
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
            <strong><span id="priceYoung">{{ single.student }}</span> under 30<span class="pair-total-alt"><span id="priceRegular">{{ single.regular }}</span> for 30+</span></strong>
        </div>

        <p>By registering, you accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>

        <button type="submit" id="submitBtn">Register for the beginners class</button>
    </form>

    {% if fd.enabled %}
    <p class="pair-intro" id="friendNote"{% if fd.last_day %} data-last-day="{{ fd.last_day }}"{% endif %}>
        Coming with someone? Sign up together on the
        <a href="/registration_friend">with-a-friend form</a> and you each get
        {{ fd.percent }}% off: {{ per_person_young }} DKK instead of {{ fd.base_young }} under 30,
        {{ per_person }} DKK instead of {{ fd.base }} for 30+.{% if fd.last_day %} Sign up by {{ fd.last_day_text }}.{% endif %}
    </p>
    {% if fd.last_day %}<script>
      (function () {
        var el = document.getElementById('friendNote'), d = new Date();
        var today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        if (el.getAttribute('data-last-day') < today) el.hidden = true;
      })();
    </script>{% endif %}
    {% endif %}

    <div class="back-link">
        <a href="/beginner/">← Back to the beginners class</a>
    </div>
</div>
