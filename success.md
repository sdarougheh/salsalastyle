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

<p>Your registration is only valid after payment.</p>

{% capture pay %}
<p>
Please MobilePay the total to Box {{ site.mobilepay.classes.box }}
(<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
</p>
{% endcapture %}
{% include payment_window.html pay=pay %}

<p>
To register for more courses, please return to <a href="/registration">registration</a>.
</p>

<script>
// The registration form passes the total the server computed as ?amount=.
(function () {
  var amount = parseInt(new URLSearchParams(window.location.search).get('amount'), 10);
  if (amount > 0) {
    document.getElementById('totalValue').textContent = amount + ' DKK';
    document.getElementById('totalBox').hidden = false;
  }
})();
</script>
