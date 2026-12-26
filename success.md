---
layout: page
title: Registration
---

<h3>Success</h3>

<p>
Thank you for signing up! A confirmation email with your classes, the amount due and links to
add the classes to your calendar will arrive in a few minutes. If you can't find it, please
check your spam folder.
</p>

<div class="pair-total" id="totalBox" hidden>
  <span>Total due</span>
  <strong id="totalValue"></strong>
</div>

<p id="exVatNote" hidden>
This price is without VAT: you are signing up before 1 January 2027, when we start charging VAT, so
it is cheaper now for anyone 30 or over.
</p>

<p>Your registration is only valid after payment.</p>

{% capture pay %}
<p>
Please MobilePay the total to Box {{ site.mobilepay.classes.box }}
(<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
</p>
{% endcapture %}
{%- comment -%}
A Beginners-only sign-up by someone under 30 pays straight away (?pay=now from
the form); every other sign-up waits for the payment window.
{%- endcomment -%}
<div id="payNowBox" hidden>
<p class="payment-now-note">
<strong>Please pay now</strong> to keep your place: MobilePay the total to
Box {{ site.mobilepay.classes.box }} (<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
</p>
</div>
<div id="payLaterBox">
{% include payment_window.html pay=pay %}
</div>

<p>
To register for more courses, please return to <a href="/registration">registration</a>.
</p>

<script>
// The registration form passes the total the server computed as ?amount=.
(function () {
  var q = new URLSearchParams(window.location.search);
  if (q.get('pay') === 'now') {
    document.getElementById('payNowBox').hidden = false;
    document.getElementById('payLaterBox').hidden = true;
  }
  if (q.get('exvat') === '1') document.getElementById('exVatNote').hidden = false;
  var amount = parseInt(q.get('amount'), 10);
  if (amount > 0) {
    document.getElementById('totalValue').textContent = amount + ' DKK';
    document.getElementById('totalBox').hidden = false;
  }
})();
</script>
