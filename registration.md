---
layout: page
title: Class Registration
lede: "Sign up for our salsa classes in Copenhagen: Beginners, Improver, Intermediate 1 and Intermediate 2."
---

<script>
document.addEventListener('DOMContentLoaded', function() {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};
    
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

    // Lead or follow is chosen per class: ticking a class reveals its own
    // role picker, which is required while the class is ticked and cleared
    // when it is unticked (a hidden field is never `required`, which browsers
    // refuse to validate because they cannot focus it).
    document.querySelectorAll('.class-option').forEach(function(option) {
        const box = option.querySelector('input[name="class"]');
        const role = option.querySelector('.class-role');
        function sync() {
            role.hidden = !box.checked;
            role.required = box.checked;
            if (!box.checked) role.value = '';
            role.setCustomValidity('');   // a hidden, still-invalid picker would block submit
        }
        box.addEventListener('change', sync);
        // The browser's own "Please select an item in the list" says nothing
        // about what is missing.
        role.addEventListener('invalid', function() { role.setCustomValidity('Please select lead/follow'); });
        role.addEventListener('change', function() { role.setCustomValidity(''); });
        sync();
    });

    function selectedRoles() {
        const roles = {};
        document.querySelectorAll('.class-option').forEach(function(option) {
            const box = option.querySelector('input[name="class"]');
            if (box.checked) roles[box.value] = option.querySelector('.class-role').value;
        });
        return roles;
    }

    // `role` is still sent as one string for the backend version that only
    // knows a single role per registration: the role itself when every class
    // has the same one, otherwise "Lead (Intermediate 1), Follow (Beginners)".
    // The current backend reads `roles` per class instead.
    function combinedRole(roles) {
        const values = Object.keys(roles).map(function(c) { return roles[c]; });
        if (values.every(function(v) { return v === values[0]; })) return values[0] || '';
        return Object.keys(roles).map(function(c) {
            const option = document.querySelector('input[name="class"][value="' + c + '"]').closest('.class-option');
            return roles[c] + ' (' + option.dataset.short + ')';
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
            return;
        }
        
        // Disable button
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';
        
        // Execute reCAPTCHA
        grecaptcha.ready(function() {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function(token) {
                
                // Get form data
                const formData = {
                    form: 'season',
                    name: document.getElementById('name').value,
                    young: document.getElementById('young').checked ? 'Yes' : 'No',
                    email: document.getElementById('email').value,
                    classes: selectedClasses,
                    roles: selectedRoles(),
                    role: combinedRole(selectedRoles()),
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
                .then(response => {
                    console.log('Response status:', response.status);
                    return response.text();
                })
                .then(text => {
                    console.log('Response text:', text);
                    const data = JSON.parse(text);
                    console.log('Parsed data:', data);
                    if (data.result === 'success') {
                        if (data.offer) { try { localStorage.removeItem('sls_offer'); } catch (e) {} }
                        // Fire analytics events on confirmed success (non-PII only).
                        try {
                            window.dataLayer = window.dataLayer || [];
                            window.dataLayer.push({
                                event: 'registration_submit',
                                classes: selectedClasses,
                                role: combinedRole(selectedRoles()),
                                young_student: document.getElementById('young').checked,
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
        <div class="form-group">
            <label for="name">Full Name *</label>
            <input type="text" id="name" name="name" required>
        </div>
        
        <div class="form-group checkbox-group">
            <label>
                <input type="checkbox" id="young" name="young">
                I am under 30 years old.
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
        
        <div class="form-group">
            <label for="email">Email *</label>
            <input type="email" id="email" name="email" required>
        </div>
        
        <div class="form-group">
            <label>Which classes, and do you lead or follow in each? (you can select multiple, but don't need to register again for classes you already registered for earlier.) *</label>
            <div class="checkbox-list">
                <div class="class-option" data-short="Intermediate 1">
                    <label><input type="checkbox" name="class" value="Intermediate 1 New Year 2027"> Intermediate 1 - Wednesday 19:00</label>
                    <select class="class-role" aria-label="Lead or follow in Intermediate 1" hidden>
                        <option value="">Lead or follow?</option>
                        <option value="Lead">Lead</option>
                        <option value="Follow">Follow</option>
                        <option value="Either">Either</option>
                    </select>
                </div>
                <div class="class-option" data-short="Intermediate 2">
                    <label><input type="checkbox" name="class" value="Intermediate 2 New Year 2027"> Intermediate 2 - Wednesday 20:00</label>
                    <select class="class-role" aria-label="Lead or follow in Intermediate 2" hidden>
                        <option value="">Lead or follow?</option>
                        <option value="Lead">Lead</option>
                        <option value="Follow">Follow</option>
                        <option value="Either">Either</option>
                    </select>
                </div>
                <div class="class-option" data-short="Beginners">
                    <label><input type="checkbox" name="class" value="Beginners New Year 2027"> Beginners - Thursday 19:00</label>
                    <select class="class-role" aria-label="Lead or follow in Beginners" hidden>
                        <option value="">Lead or follow?</option>
                        <option value="Lead">Lead</option>
                        <option value="Follow">Follow</option>
                        <option value="Either">Either</option>
                    </select>
                </div>
                <div class="class-option" data-short="Improver">
                    <label><input type="checkbox" name="class" value="Improver New Year 2027"> Improver - Thursday 20:00</label>
                    <select class="class-role" aria-label="Lead or follow in Improver" hidden>
                        <option value="">Lead or follow?</option>
                        <option value="Lead">Lead</option>
                        <option value="Follow">Follow</option>
                        <option value="Either">Either</option>
                    </select>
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