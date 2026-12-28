---
layout: page
title: Class Registration
lede: "Sign up for our salsa classes in Copenhagen: Beginners, Improver, Intermediate 1 and Intermediate 2."
---

{% include class_limits.html %}
<script>
document.addEventListener('DOMContentLoaded', function() {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};
    
    // Lead or follow is chosen per class: ticking a class reveals its own
    // role picker, which is required (except for Beginners, where it is
    // optional) while the class is ticked and cleared
    // when it is unticked (a hidden field is never `required`, which browsers
    // refuse to validate because they cannot focus it).
    document.querySelectorAll('.class-option').forEach(function(option) {
        const box = option.querySelector('input[name="class"]');
        const role = option.querySelector('.class-role');
        const pills = role.querySelectorAll('input');
        function clearError() { pills.forEach(function(p) { p.setCustomValidity(''); }); }
        function sync() {
            option.classList.toggle('is-on', box.checked);
            role.disabled = !box.checked;   // a disabled picker is not validated
            if (!box.checked) pills.forEach(function(p) { p.checked = p.defaultChecked; });   // back to none, or "Not sure yet"
            clearError();
            syncWaiting();
        }
        box.addEventListener('change', sync);
        pills.forEach(function(p) {
            p.addEventListener('invalid', function() { p.setCustomValidity('Please select lead/follow'); });
            p.addEventListener('change', clearError);
            p.addEventListener('change', syncWaiting);
        });
        // The browser's back button brings ticks back without a change event.
        window.addEventListener('pageshow', sync);
        sync();
    });

    function selectedRoles() {
        const roles = {};
        document.querySelectorAll('.class-option').forEach(function(option) {
            const box = option.querySelector('input[name="class"]');
            const picked = option.querySelector('.class-role input:checked');
            if (box.checked) roles[box.value] = picked ? picked.value : '';
        });
        return roles;
    }

    // The ticked classes with no free spot for this person: joining those means
    // joining their waiting list (class_limits.html).
    function waitingClasses() {
        const roles = selectedRoles();
        return Object.keys(roles).filter(function(c) { return SLSLimits.note(c, roles[c]); });
    }
    function submitLabel() {
        const ticked = document.querySelectorAll('input[name="class"]:checked').length;
        return ticked && waitingClasses().length === ticked ? 'Join the waiting list' : 'Submit Registration';
    }
    function syncWaiting() {
        const roles = selectedRoles();
        document.querySelectorAll('.class-option').forEach(function(option) {
            const c = option.querySelector('input[name="class"]').value;
            SLSLimits.show(option.querySelector('.wait-note'), c in roles ? SLSLimits.note(c, roles[c]) : null);
            option.querySelector('[data-full]').hidden = !SLSLimits.full(c);
        });
        const btn = document.getElementById('submitBtn');
        if (!btn.disabled) btn.textContent = submitLabel();
    }
    SLSLimits.onChange(syncWaiting);
    syncWaiting();

    // `role` is still sent as one string for the backend version that only
    // knows a single role per registration: the role itself when every class
    // has the same one, otherwise "Lead (Intermediate 1), Follow (Beginners)".
    // The current backend reads `roles` per class instead.
    function combinedRole(roles) {
        const values = Object.keys(roles).map(function(c) { return roles[c]; });
        if (values.every(function(v) { return v === values[0]; })) return values[0] || '';
        return Object.keys(roles).map(function(c) {
            const option = document.querySelector('input[name="class"][value="' + c + '"]').closest('.class-option');
            return (roles[c] || 'No role') + ' (' + option.dataset.short + ')';
        }).join(', ');
    }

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
            classError.scrollIntoView({ block: 'center' });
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
                    form: 'season',
                    ...person,
                    classes: selectedClasses,
                    roles: selectedRoles(),
                    waitlist: waitingClasses(),
                    role: combinedRole(selectedRoles()),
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
                .then(response => {
                    console.log('Response status:', response.status);
                    return response.text();
                })
                .then(text => {
                    console.log('Response text:', text);
                    const data = JSON.parse(text);
                    console.log('Parsed data:', data);
                    if (data.code === 'full' || data.code === 'spot_open') {
                        // Changed while they were filling in the form.
                        return SLSLimits.refresh().then(function() { throw { show: SLSLimits.changed(data) }; });
                    }
                    if (data.result === 'success') {
                        SLSSignup.done();
                        const onWaitlist = data.waitlist || [];
                        if (data.offer) { try { localStorage.removeItem('sls_offer'); } catch (e) {} }
                        // Only the waiting list: not a sign-up yet, so no conversion is counted.
                        if (onWaitlist.length === selectedClasses.length) { window.location.href = 'waitlist.html?class=1'; return; }
                        // Fire analytics events on confirmed success (non-PII only).
                        try {
                            window.dataLayer = window.dataLayer || [];
                            window.dataLayer.push({
                                event: 'registration_submit',
                                classes: selectedClasses.filter(function(c) { return onWaitlist.indexOf(c) < 0; }),
                                role: combinedRole(selectedRoles()),
                                young_student: person.young === 'Yes',
                                referral: window.SLSReferral || ''
                            });
                            if (window.gtag) window.gtag('event', 'sign_up', {
                                method: 'class',
                                referral: window.SLSReferral || ''
                            });
                        } catch (e) { /* analytics push must not block redirect */ }
                        // The total due, as computed by the server, for the success page.
                        const next = new URLSearchParams();
                        if (typeof data.amount === 'number') next.set('amount', data.amount);
                        if (data.payNow) next.set('pay', 'now');   // Beginners only: pay straight away
                        if (data.exVat) next.set('exvat', '1');    // 30+ paying before VAT starts
                        if (onWaitlist.length) next.set('waitlist', '1');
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
    // A "Sign up" link in the homepage schedule names its class (?class=improver,
    // the data-short as a slug): tick it, the visitor can still change it.
    document.addEventListener('DOMContentLoaded', function () {
        var wanted = (new URLSearchParams(window.location.search).get('class') || '').toLowerCase();
        if (!wanted) return;
        document.querySelectorAll('.class-option').forEach(function (option) {
            var slug = option.getAttribute('data-short').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            var box = option.querySelector('input[name="class"]');
            if (slug !== wanted || box.checked) return;
            box.checked = true;
            box.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });

    // Offers: someone who came through a personal offer link (see
    // referral.js) sees the offer, and its class is ticked for them. The token
    // is sent only once the backend has said it is valid; the backend checks
    // it again and decides the price (pricing.js: each class gets its one
    // biggest discount, so another class still gets the usual 10%).
    document.addEventListener('DOMContentLoaded', function () {
        if (!window.SLSOffer) return;
        var base = {{ site.registration_endpoint | jsonify }}.replace(/\/v1\/registrations$/, '/v1/offer/');
        fetch(base + encodeURIComponent(window.SLSOffer))
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (!d.valid) return;
                window.SLSOfferValid = window.SLSOffer;
                var short = d.course;
                document.querySelectorAll('input[name="class"]').forEach(function (box) {
                    if (box.value !== d.course) return;
                    short = box.closest('.class-option').getAttribute('data-short') || d.course;
                    if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
                });
                var note = document.getElementById('offerNote');
                note.querySelector('[data-offer-title]').textContent = 'Hi ' + d.firstName + '! ' + d.percent + '% off ' + short + ' for you';
                note.querySelector('[data-offer-text]').textContent = (d.headline ? d.headline + ' ' : '') +
                    'We have ticked ' + short + ' for you. If you add another class, that class gets our usual 10% off for booking two. ' +
                    'Please use the same email address you used for your current course.';
                note.hidden = false;
            })
            .catch(function () { /* no offer shown; normal prices */ });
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
        // Count the opened invite link once per browser (no personal data is
        // sent: only the code, which the request carries anyway).
        var urlCode = (new URLSearchParams(window.location.search).get('invite') || '').toUpperCase();
        function clickFlag(code) {
            if (code !== urlCode) return '';
            try {
                if (localStorage.getItem('sls_invite_seen_' + code)) return '';
                localStorage.setItem('sls_invite_seen_' + code, '1');
            } catch (e) { return ''; }
            return '?click=1';
        }
        function check() {
            var code = (f.value || '').trim().toUpperCase();
            if (code === asked) return;
            asked = code;
            if (code.length !== 6) { note.hidden = true; hint.hidden = false; return; }
            fetch(base + encodeURIComponent(code) + clickFlag(code))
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
        {{ site.season.name }}: 6 weeks, Wednesdays and Thursdays from {{ site.season.dates }}.
        Sign up now — payment opens on {{ site.season.payment_opens_text }}.
    </p>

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
            <label id="classesLabel">Which classes would you like? *</label>
            <p class="pick-hint">Choose one or more. Leave out classes you have already signed up for.</p>
            <div class="pick-list" role="group" aria-labelledby="classesLabel">
                <div class="class-option pick" data-short="Intermediate 1">
                    <label class="pick-head">
                        <input type="checkbox" name="class" value="Intermediate 1 New Year 2027">
                        <span class="pick-text"><span class="pick-name">Intermediate 1</span> <span class="pick-when">Wednesday 19:00</span> <span class="spots-left" data-full hidden>This class is full</span></span>
                        <span class="pick-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
                    </label>
                    <div class="pick-more"><div>
                        <fieldset class="class-role" disabled>
                            <legend>Do you lead or follow<span class="sr-only"> in Intermediate 1</span>?</legend>
                            <div class="role-pills">
                                <label><input type="radio" name="role-intermediate-1" value="Lead" required> Lead</label>
                                <label><input type="radio" name="role-intermediate-1" value="Follow" required> Follow</label>
                                <label><input type="radio" name="role-intermediate-1" value="Either" required> Either</label>
                            </div>
                        </fieldset>
                        <div class="wait-note" role="status" hidden><strong></strong><span></span></div>
                    </div></div>
                </div>
                <div class="class-option pick" data-short="Intermediate 2">
                    <label class="pick-head">
                        <input type="checkbox" name="class" value="Intermediate 2 New Year 2027">
                        <span class="pick-text"><span class="pick-name">Intermediate 2</span> <span class="pick-when">Wednesday 20:00</span> <span class="spots-left" data-full hidden>This class is full</span></span>
                        <span class="pick-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
                    </label>
                    <div class="pick-more"><div>
                        <fieldset class="class-role" disabled>
                            <legend>Do you lead or follow<span class="sr-only"> in Intermediate 2</span>?</legend>
                            <div class="role-pills">
                                <label><input type="radio" name="role-intermediate-2" value="Lead" required> Lead</label>
                                <label><input type="radio" name="role-intermediate-2" value="Follow" required> Follow</label>
                                <label><input type="radio" name="role-intermediate-2" value="Either" required> Either</label>
                            </div>
                        </fieldset>
                        <div class="wait-note" role="status" hidden><strong></strong><span></span></div>
                    </div></div>
                </div>
                <div class="class-option pick" data-short="Beginners">
                    <label class="pick-head">
                        <input type="checkbox" name="class" value="Beginners New Year 2027">
                        <span class="pick-text"><span class="pick-name">Beginners</span> <span class="pick-when">Thursday 19:00</span> <span class="spots-left" data-full hidden>This class is full</span></span>
                        <span class="pick-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
                    </label>
                    <div class="pick-more"><div>
                        {% include beginner_role.html name="role-beginners" legend="Lead or follow?" disabled=true %}
                        <div class="wait-note" role="status" hidden><strong></strong><span></span></div>
                    </div></div>
                </div>
                <div class="class-option pick" data-short="Improver">
                    <label class="pick-head">
                        <input type="checkbox" name="class" value="Improver New Year 2027">
                        <span class="pick-text"><span class="pick-name">Improver</span> <span class="pick-when">Thursday 20:00</span> <span class="spots-left" data-full hidden>This class is full</span></span>
                        <span class="pick-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
                    </label>
                    <div class="pick-more"><div>
                        <fieldset class="class-role" disabled>
                            <legend>Do you lead or follow<span class="sr-only"> in Improver</span>?</legend>
                            <div class="role-pills">
                                <label><input type="radio" name="role-improver" value="Lead" required> Lead</label>
                                <label><input type="radio" name="role-improver" value="Follow" required> Follow</label>
                                <label><input type="radio" name="role-improver" value="Either" required> Either</label>
                            </div>
                        </fieldset>
                        <div class="wait-note" role="status" hidden><strong></strong><span></span></div>
                    </div></div>
                </div>
            </div>
            <div id="classError" class="field-error">Please select at least one class</div>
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
        <p>By registering, you accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>
        
        <button type="submit" id="submitBtn">Submit Registration</button>
    </form>
    
    <div class="back-link">
        <a href="/#schedule">← Back to schedule</a>
    </div>
</div>