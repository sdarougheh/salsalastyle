---
layout: page
title: "Give salsa for Christmas"
permalink: /gift/
seo_title: "Salsa LA-Style · Give a salsa course for Christmas"
lede: "A Christmas present for two: a 6-week beginners salsa course in Copenhagen for you and your partner, starting in January."
image: /assets/images/photo-class-1.png
---

{%- assign fd = site.friend_discount -%}
{%- assign keep = 100 | minus: fd.percent -%}
{%- assign per_person = fd.base | times: keep | divided_by: 100 -%}
{%- assign per_person_young = fd.base_young | times: keep | divided_by: 100 -%}

<div class="gift-page" markdown="1">

<p class="gift-lede">
  A present you open together: six Thursday evenings learning to dance salsa,
  you and the person you give it to.
</p>

<img class="gift-photo" src="{{ '/assets/images/photo-class-1.png' | relative_url }}" alt="A beginners salsa class at Salsa LA-Style in Copenhagen">

<div class="pair-banner">
  <div class="pair-banner-badge">−{{ fd.percent }}%</div>
  <div>
    <strong>{{ fd.percent }}% off for both of you.</strong>
    <strong>{{ per_person_young }} DKK</strong> per person under 30,
    <strong>{{ per_person }} DKK</strong> per person 30+ (incl. VAT).
    {%- assign weeks = site.season.weeks | minus: site.season.exdates.size %}
    Six weeks of classes: that is {{ per_person_young | divided_by: weeks }} DKK per class under 30,
    {{ per_person | divided_by: weeks }} DKK for 30+.
  </div>
</div>

<p class="gift-cta">
  <a class="gift-button" href="{{ '/registration_friend?gift=1' | relative_url }}">Give the course</a>
</p>

## What you are giving

- **A beginners salsa course for two.** Six weeks, one hour a week, built for people who have never danced before.
- **Thursdays 19:00–20:00**, January 7 – February 11, 2027.
- **Inflow Studio**, Heimdalsgade 35, 2nd floor, 2200 Copenhagen N.
- **No experience needed.** We start from the first step. We rotate partners in class, so you both get to dance with everyone, and with each other.

## How it works

1. **Sign up both of you** on one form and tick <em>This is a gift (surprise)</em>.
2. **Only you hear from us.** The confirmation goes to you alone; the person you are giving it to gets no email.
3. **Pay for both in one MobilePay payment** straight after signing up.
4. **Tell them at Christmas**, and come dancing together on January 7.

<p class="gift-cta">
  <a class="gift-button" href="{{ '/registration_friend?gift=1' | relative_url }}">Give the course</a>
</p>

<p class="back-link">
  Curious what the class is like? See <a href="{{ '/beginner/' | relative_url }}">the beginners class</a>.
</p>

</div>
