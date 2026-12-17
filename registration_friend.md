---
layout: page
title: Registration
seo_title: "Salsa LA-Style · Sign up with a friend"
lede: "Sign up for our Copenhagen beginners salsa class together with a friend and you both get 20% off."
---

{%- assign fd = site.friend_discount -%}
{%- assign keep = 100 | minus: fd.percent -%}
{%- assign per_person = fd.base | times: keep | divided_by: 100 -%}
{%- assign per_person_young = fd.base_young | times: keep | divided_by: 100 -%}

<script>
document.addEventListener('DOMContentLoaded', function() {
    const SCRIPT_URL = {{ site.registration_endpoint | jsonify }};

    // Both people are registered in a single submission, so the two rows in the
    // sheet always share one pair id and one payment.
    const PAIR_CLASS  = {{ fd.class | jsonify }};

    // Each person pays their own discounted price, which depends on age: 30+
    // prices include VAT, under-30 prices do not. Ticking "under 30" is both a
    // price claim and a tax-documentation trigger (see registration.md), so it
    // reveals that person's date-of-birth and address fields.
    const PRICE_30PLUS = {{ per_person }};
    const PRICE_YOUNG  = {{ per_person_young }};
    const DETAIL_FIELDS = ['dob', 'street', 'postcode', 'city'];
    const today = new Date().toISOString().slice(0, 10);

    function isYoung(n) { return document.getElementById('young' + n).checked; }
    function priceFor(n) { return isYoung(n) ? PRICE_YOUNG : PRICE_30PLUS; }
    // A valid invite code (refer a friend) takes its discount off the pair as
    // a whole, half from each of you. Set by the invite check further down.
    let inviteOff = 0;
    function pairAmount() { return priceFor(1) + priceFor(2) - inviteOff; }
    function showTotal() { document.getElementById('pairTotal').textContent = pairAmount() + ' DKK'; }

    function syncPerson(n) {
        const wanted = isYoung(n);
        document.getElementById('youngDetails' + n).hidden = !wanted;
        DETAIL_FIELDS.forEach(function(id) {
            const field = document.getElementById(id + n);
            field.required = wanted;
            if (!wanted) field.value = '';
        });
        showTotal();
    }

    // "This is a gift (surprise)": you (the first box) give the course to the friend, who
    // then gets no confirmation mail. /gift links here with ?gift=1.
    const giftBox = document.getElementById('gift');
    function submitLabel() { return giftBox.checked ? 'Give the course' : 'Register us both'; }
    function syncGift() {
        document.getElementById('giftNote').hidden = !giftBox.checked;
        document.getElementById('legend1').textContent = 'You';
        document.getElementById('legend2').textContent = giftBox.checked ? 'Who the gift is for' : 'Your friend';
        document.getElementById('registrationForm').classList.toggle('is-gift', giftBox.checked);
        document.getElementById('submitBtn').textContent = submitLabel();
    }
    if (new URLSearchParams(window.location.search).get('gift') === '1') giftBox.checked = true;
    giftBox.addEventListener('change', syncGift);
    syncGift();

    [1, 2].forEach(function(n) {
        document.getElementById('dob' + n).max = today;
        document.getElementById('young' + n).addEventListener('change', function() { syncPerson(n); });
        syncPerson(n);
    });

    document.getElementById('registrationForm').addEventListener('submit', function(e) {
        e.preventDefault();

        const submitBtn = document.getElementById('submitBtn');
        const errorMessage = document.getElementById('errorMessage');
        const emailError = document.getElementById('emailError');

        errorMessage.style.display = 'none';
        emailError.style.display = 'none';

        // Dancing role is deliberately not asked. It is jargon a first-timer does
        // not have, and we rotate partners in class anyway. The key is still sent
        // so the payload shape matches the other registration forms.
        const people = [1, 2].map(function (n) {
            return {
                name:     document.getElementById('name' + n).value.trim(),
                email:    document.getElementById('email' + n).value.trim(),
                role:     '',
                young:    isYoung(n) ? 'Yes' : 'No',
                amount:   priceFor(n) - inviteOff / 2,
                dob:      document.getElementById('dob' + n).value,
                street:   document.getElementById('street' + n).value,
                postcode: document.getElementById('postcode' + n).value,
                city:     document.getElementById('city' + n).value
            };
        });
        const PAIR_AMOUNT = pairAmount();

        // Two different people, so two different email addresses — otherwise
        // one of them never gets the confirmation.
        if (people[0].email.toLowerCase() === people[1].email.toLowerCase()) {
            emailError.style.display = 'block';
            return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';

        grecaptcha.ready(function() {
            grecaptcha.execute('6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4', {action: 'submit'}).then(function(token) {

                const formData = {
                    type: 'pair',
                    gift: giftBox.checked,
                    classes: [PAIR_CLASS],
                    discount: '{{ fd.percent }}%',
                    amount: PAIR_AMOUNT,
                    currency: 'DKK',
                    people: people,
                    invite: (document.getElementById('invite').value || '').trim().toUpperCase(),
                    comments: document.getElementById('comments').value,
                    referral: window.SLSReferral || '',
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
                        // Fire analytics events on confirmed success (non-PII only).
                        try {
                            window.dataLayer = window.dataLayer || [];
                            window.dataLayer.push({
                                event: 'registration_submit',
                                registration_type: 'pair',
                                classes: [PAIR_CLASS],
                                participants: 2,
                                value: PAIR_AMOUNT,
                                currency: 'DKK',
                                referral: window.SLSReferral || ''
                            });
                            if (window.gtag) window.gtag('event', 'sign_up', {
                                method: 'class_pair',
                                value: PAIR_AMOUNT,
                                currency: 'DKK',
                                referral: window.SLSReferral || ''
                            });
                        } catch (e) { /* analytics push must not block redirect */ }
                        // The pair id (from the sheet) doubles as the payment
                        // reference, so pass it along to the success page.
                        // The new backend returns the amount it computed; trust that over the page's own sum.
                        const params = new URLSearchParams({ amount: String(data.amount || PAIR_AMOUNT) });
                        if (data.pairId) params.set('ref', data.pairId);
                        if (data.gift) params.set('gift', '1');
                        if (data.exVat) params.set('exvat', '1');
                        window.location.href = 'success_friend.html?' + params.toString();
                    } else {
                        throw new Error(data.error || 'Submission failed');
                    }
                })
                .catch(function(error) {
                    console.error('Full error:', error);
                    errorMessage.style.display = 'block';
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

    // Refer a friend: only for someone who came through a student's invite
    // link (see referral.js). The code takes its discount off the pair; the
    // backend checks that at least one of you is new and prices it itself.
    (function () {
        const f = document.getElementById('invite');
        const note = document.getElementById('inviteNote');
        const hint = document.getElementById('inviteHint');
        const base = SCRIPT_URL.replace(/\/v1\/registrations$/, '/v1/invite/');
        let asked = '';
        function check() {
            const code = (f.value || '').trim().toUpperCase();
            if (code === asked) return;
            asked = code;
            if (code.length !== 6) { note.hidden = true; hint.hidden = false; inviteOff = 0; showTotal(); return; }
            fetch(base + encodeURIComponent(code))
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (code !== asked) return;
                    hint.hidden = true;
                    note.hidden = false;
                    if (d.valid) {
                        note.className = 'invite-note ok';
                        note.textContent = 'You were invited by ' + d.firstName + '! If at least one of you is new to Salsa LA-Style, you get ' +
                            d.discount + ' DKK off together (' + (d.discount / 2) + ' each).';
                        inviteOff = d.discount;
                    } else {
                        note.className = 'invite-note bad';
                        note.textContent = "We don't recognise this code. Please check it, or leave the field empty.";
                        inviteOff = 0;
                    }
                    showTotal();
                })
                .catch(function () { note.hidden = true; hint.hidden = false; });
        }
        // No invite link, no code field.
        if (!window.SLSInvite) return;
        document.getElementById('inviteGroup').hidden = false;
        if (!f.value) f.value = window.SLSInvite;
        f.addEventListener('input', check);
        check();
    })();
});
</script>

<script src="https://www.google.com/recaptcha/api.js?render=6LcOef4tAAAAAAgmxguJSyuVZx1XLUriNqRkBkE4"></script>

<div class="registration-container">
    <h1>Sign up with a friend</h1>

    <div class="pair-banner">
        <div class="pair-banner-badge">−{{ fd.percent }}%</div>
        <div>
            <strong>Beginners class only.</strong>
            Sign up together with a friend and you each get {{ fd.percent }}% off the
            {{ site.season.name }} course (Thursdays 19:00, {{ site.season.dates }}):
            <strong>{{ per_person_young }} DKK</strong> instead of {{ fd.base_young }} if you are under 30,
            <strong>{{ per_person }} DKK</strong> instead of {{ fd.base }} if you are 30+ (incl. VAT).
        </div>
    </div>

    <p class="pair-intro">
        Fill in both of you below — this one form registers you both, and one
        person pays for the pair, straight after signing up.
        Signing up on your own instead? Use the <a href="/registration">normal registration form</a>.
    </p>

    <div id="errorMessage" class="error">
        Something went wrong. Please try again.
    </div>

    <form id="registrationForm">
        <div class="form-group checkbox-group gift-option">
            <label>
                <input type="checkbox" id="gift" name="gift">
                This is a gift (surprise)
            </label>
            <div id="giftNote" class="gift-note" hidden>
                <svg class="gift-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"/><path d="M12 8v13"/><path d="M12 8C10.5 4 6.5 3.5 6.5 6S10 8 12 8z"/><path d="M12 8c1.5-4 5.5-4.5 5.5-2S14 8 12 8z"/></svg>
                <div>
                <strong class="gift-note-title">A gift for two <span class="gift-stars" aria-hidden="true">✦ ✦</span></strong>
                We will not email the person you are giving it to: the confirmation goes only to you.
                We still need their email address for the course itself.
                </div>
            </div>
        </div>

        <fieldset class="pair-person">
            <legend id="legend1">You</legend>

            <div class="form-group">
                <label for="name1">Full Name *</label>
                <input type="text" id="name1" name="name1" required>
            </div>

            <div class="form-group">
                <label for="email1">Email *</label>
                <input type="email" id="email1" name="email1" required>
            </div>

            <div class="form-group checkbox-group">
                <label>
                    <input type="checkbox" id="young1" name="young1">
                    Under 30 years old.
                </label>
            </div>

            <!-- Under-30 details, as on registration.md: SKAT needs date of
                 birth and address to evidence the VAT exemption. -->
            <div id="youngDetails1" class="young-details" hidden>
                <p class="role-notice">
                    Danish VAT rules exempt dance teaching for participants under 30. To apply that
                    exemption we need to document the birthday and current living address.
                </p>
                <div class="form-group">
                    <label for="dob1">Date of birth *</label>
                    <input type="date" id="dob1" name="dob1" min="1900-01-01">
                </div>
                <div class="form-group">
                    <label for="street1">Street and number *</label>
                    <input type="text" id="street1" name="street1">
                </div>
                <div class="form-group field-row">
                    <div>
                        <label for="postcode1">Postcode *</label>
                        <input type="text" id="postcode1" name="postcode1" inputmode="numeric">
                    </div>
                    <div>
                        <label for="city1">City *</label>
                        <input type="text" id="city1" name="city1">
                    </div>
                </div>
            </div>
        </fieldset>

        <fieldset class="pair-person">
            <legend id="legend2">Your friend</legend>

            <div class="form-group">
                <label for="name2">Full Name *</label>
                <input type="text" id="name2" name="name2" required>
            </div>

            <div class="form-group">
                <label for="email2">Email *</label>
                <input type="email" id="email2" name="email2" required>
                <div id="emailError" class="field-error">You and your friend need different email addresses</div>
            </div>

            <div class="form-group checkbox-group">
                <label>
                    <input type="checkbox" id="young2" name="young2">
                    Under 30 years old.
                </label>
            </div>

            <!-- Under-30 details, as on registration.md: SKAT needs date of
                 birth and address to evidence the VAT exemption. -->
            <div id="youngDetails2" class="young-details" hidden>
                <p class="role-notice">
                    Danish VAT rules exempt dance teaching for participants under 30. To apply that
                    exemption we need to document the birthday and current living address.
                </p>
                <div class="form-group">
                    <label for="dob2">Date of birth *</label>
                    <input type="date" id="dob2" name="dob2" min="1900-01-01">
                </div>
                <div class="form-group">
                    <label for="street2">Street and number *</label>
                    <input type="text" id="street2" name="street2">
                </div>
                <div class="form-group field-row">
                    <div>
                        <label for="postcode2">Postcode *</label>
                        <input type="text" id="postcode2" name="postcode2" inputmode="numeric">
                    </div>
                    <div>
                        <label for="city2">City *</label>
                        <input type="text" id="city2" name="city2">
                    </div>
                </div>
            </div>
        </fieldset>

        <div class="form-group">
            <label>Class</label>
            <div class="pair-class">Beginners — Thursday 19:00 ({{ site.season.name }})</div>
        </div>

        <!-- Only shown to someone who came through a friend's invite link. -->
        <div class="form-group" id="inviteGroup" hidden>
            <label for="invite">Invited by a friend? Their code</label>
            <input type="text" id="invite" name="invite" maxlength="6" autocomplete="off"
                   style="text-transform:uppercase" placeholder="e.g. AB3CD4">
            <p class="hint" id="inviteHint">New to Salsa LA-Style? With a friend's code the two of you get {{ site.referral.discount }} DKK off together.</p>
            <p class="invite-note" id="inviteNote" hidden></p>
        </div>

        <div class="form-group">
            <label for="comments">Comments or questions</label>
            <textarea id="comments" name="comments"></textarea>
        </div>

        <div class="pair-total">
            <span>Total for both of you</span>
            <strong id="pairTotal">{{ per_person | times: 2 }} DKK</strong>
        </div>

        <p>By registering, you both accept our <a href="/terms" target="_blank">Terms and Conditions</a>.</p>

        <button type="submit" id="submitBtn">Register us both</button>
    </form>

    <div class="back-link">
        <a href="/beginner/">← Back to the beginners class</a>
    </div>
</div>
