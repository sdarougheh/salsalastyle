---
layout: page
title: Registration
---

<h3>Success</h3>

<p>
Thank you for signing up! Please note that your registration is only valid after payment.
</p>

{% capture pay %}
<p>
For payment, please mobile pay the correct amount to
Box {{ site.mobilepay.classes.box }} (<a href="{{ site.mobilepay.classes.url }}" target="_blank">link</a>).
Please pay separately for each person.{% if site.friend_discount.enabled %} The one exception is the
<strong>With a Friend</strong> price for beginners, which is paid in one go.{% endif %}
</p>
{% endcapture %}
{% include payment_window.html pay=pay %}

<p>
To register for more courses, please return to <a href="/registration">registration</a>.
</p>

{% include class_prices.html %}