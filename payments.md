---
layout: page
title: Payments
lede: "Prices for our Copenhagen salsa classes, and how to pay by MobilePay."
---

{%- assign fd = site.friend_discount -%}

{% capture pay %}
<p>
For payment, please mobile pay the correct amount to
Box {{ site.mobilepay.classes.box }} (<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
</p>
{% endcapture %}
{% include payment_window.html pay=pay %}

<p>
Prices for 30+ include 25% Danish VAT. Dance teaching for participants under 30 is
VAT-exempt, which is why we ask for the date of birth when you register.
</p>

<p>
<strong>One payment per person</strong> — if you're signing up several people, please
pay separately for each of them.
{% if fd.enabled %}
The one exception is the <strong>With a Friend</strong> price below: you and your friend
pay for the two of you in a single payment.
{% endif %}
</p>

{% include class_prices.html %}
