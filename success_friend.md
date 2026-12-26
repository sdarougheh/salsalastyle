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
We've registered both of you for the Beginners class (<span id="seasonName">{{ site.season.name }}</span>), with
{{ fd.percent }}% off each<span id="vatPrices"> — <strong>{{ per_person_young }} DKK</strong> per person under 30,
<strong>{{ per_person }} DKK</strong> per person 30+</span>.
</p>

<div class="pair-total" id="pairTotalBox" hidden>
  <span>One payment for both of you</span>
  <strong id="pairTotalValue"></strong>
</div>

<p id="exVatNote" hidden>
This price is without VAT: you are signing up before 1 January 2027, when we start charging VAT, so
it is cheaper now for anyone 30 or over.
</p>

<div id="giftNote" class="gift-note" hidden>
  <svg class="gift-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"/><path d="M12 8v13"/><path d="M12 8C10.5 4 6.5 3.5 6.5 6S10 8 12 8z"/><path d="M12 8c1.5-4 5.5-4.5 5.5-2S14 8 12 8z"/></svg>
  <div>
    <strong class="gift-note-title">Your gift card <span class="gift-stars" aria-hidden="true">✦ ✦</span></strong>
    This is a surprise gift, so we have not emailed your friend: the confirmation went only to you.
    Print the card, fold it in half and write your names on the back.
    <p class="gift-cta"><a class="gift-button" id="giftCard" href="{{ '/assets/gift/salsa-la-style-gift-card.pdf' | relative_url }}" target="_blank" rel="noopener">Download your gift card (PDF)</a></p>
  </div>
</div>

<p>Your registration is only valid after payment.</p>

{% capture pay %}
<p>
Mobile pay the total for both of you, in <strong>one</strong> payment, to
Box {{ site.mobilepay.classes.box }} (<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
Please don't pay separately: the pair price only applies when the two of you are paid for together.
</p>
{% endcapture %}
{%- comment -%}
A pair of under-30s pays straight away. If either is 30+ the form sends
?pay=later and the pair waits for the payment window, like the other classes.
{%- endcomment -%}
<div id="payNowBox">
{{ pay }}
</div>
<div id="payLaterBox" hidden>
{% include payment_window.html pay=pay %}
</div>

<p id="pairRef" class="pair-ref" style="display:none">
  Please write this reference in the MobilePay comment: <strong id="pairRefValue"></strong>
</p>

<script>
// The pair id comes back from the registration form as ?ref= — it lets us match
// your payment to the two of you in one go.
(function () {
  var q = new URLSearchParams(window.location.search);
  if (q.get('pay') === 'later') {
    document.getElementById('payNowBox').hidden = true;
    document.getElementById('payLaterBox').hidden = false;
  }
  // ?s=<season>: signed up through a hidden presale page for a later season
  // (site.presale in _config.yml), so name that season and its dated card.
  var PRESALE = {{ site.presale | jsonify }};
  var ps = PRESALE && Object.prototype.hasOwnProperty.call(PRESALE, q.get('s')) ? PRESALE[q.get('s')] : null;
  if (ps) {
    document.getElementById('seasonName').textContent = ps.name + ', ' + ps.dates;
    document.getElementById('giftCard').href = ps.card;
  }
  // The total depends on both people's ages, so the form passes it along.
  if (q.get('exvat') === '1') {
    document.getElementById('exVatNote').hidden = false;
    document.getElementById('vatPrices').hidden = true;
  }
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
