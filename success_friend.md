---
layout: page
title: Registration
noindex: true
---

{%- assign fd = site.friend_discount -%}
{%- assign keep = 100 | minus: fd.percent -%}
{%- assign per_person = fd.base | times: keep | divided_by: 100 -%}
{%- assign per_person_young = fd.base_young | times: keep | divided_by: 100 -%}

<h3>Success — you're both signed up</h3>

<p>
We've registered both of you for the Beginners class ({{ site.season.name }}), with
{{ fd.percent }}% off each — <strong>{{ per_person_young }} DKK</strong> per person under 30,
<strong>{{ per_person }} DKK</strong> per person 30+ (incl. VAT).
</p>

<div class="pair-total" id="pairTotalBox" hidden>
  <span>One payment for both of you</span>
  <strong id="pairTotalValue"></strong>
</div>

<p id="giftNote" class="role-notice" hidden>
  <strong>This is a surprise gift,</strong> so we have not emailed person 2.
  The confirmation went only to you.
</p>

<p>Your registration is only valid after payment.</p>

{% capture pay %}
<p>
Mobile pay the total for both of you, in <strong>one</strong> payment, to
Box {{ site.mobilepay.classes.box }} (<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
Please don't pay separately: the pair price only applies when the two of you are paid for together.
</p>
{% endcapture %}
{{ pay }}

<p id="pairRef" class="pair-ref" style="display:none">
  Please write this reference in the MobilePay comment: <strong id="pairRefValue"></strong>
</p>

<script>
// The pair id comes back from the registration form as ?ref= — it lets us match
// your payment to the two of you in one go.
(function () {
  var q = new URLSearchParams(window.location.search);
  // The total depends on both people's ages, so the form passes it along.
  var amount = parseInt(q.get('amount'), 10);
  if (amount > 0) {
    document.getElementById('pairTotalValue').textContent = amount + ' DKK';
    document.getElementById('pairTotalBox').hidden = false;
  }
  if (q.get('gift') === '1') document.getElementById('giftNote').hidden = false;
  var ref = q.get('ref');
  if (!ref) return;
  document.getElementById('pairRefValue').textContent = ref;
  document.getElementById('pairRef').style.display = '';
})();
</script>

<p>
Want to add another class on top? Head back to <a href="/registration">registration</a> —
extra classes are booked individually at the normal price.
</p>

{% include class_prices.html %}
