---
layout: page
title: Registration
---

<h3>Success</h3>

<p>
Thank you for signing up! A confirmation email with the amount due will arrive in a few minutes.
If you can't find it, please check your spam folder.
</p>

<div class="pair-total" id="totalBox" hidden>
  <span>Total due</span>
  <strong id="totalValue"></strong>
</div>

<p>
Please note that your registration is only valid after payment (exception: choreo team). For payment, please mobile pay
<span id="amountText">the correct amount (see event description)</span> to
Box {{ site.mobilepay.workshops.box }} (<a href="{{ site.mobilepay.workshops.url }}" target="_blank">link</a>).
Please pay separately for multiple participants.
To register for more courses, please return to <a href="/registration">registration</a>.
</p>

<p class="person-status" id="waitNote" hidden>You're also on the waiting list for the event that is fully booked. Please don't pay for that one yet: if a spot opens up, we'll email you.</p>

<script>
// The workshop form passes the total the server computed as ?amount=.
(function () {
  var amount = parseInt(new URLSearchParams(window.location.search).get('amount'), 10);
  if (new URLSearchParams(window.location.search).get('waitlist')) document.getElementById('waitNote').hidden = false;
  if (amount > 0) {
    document.getElementById('totalValue').textContent = amount + ' DKK';
    document.getElementById('totalBox').hidden = false;
    document.getElementById('amountText').textContent = 'the total';
  }
})();
</script>
