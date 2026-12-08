---
layout: page
title: FAQ
---

{% for item in site.data.faq %}
## {{ item.q }}{% if item.id %}
{: #{{ item.id }}}{% endif %}

{{ item.a }}

{% endfor %}
## Still not sure?

[Get in touch](/contact) — we're happy to help you figure out which class fits.

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {%- for item in site.data.faq -%}
    {
      "@type": "Question",
      "name": {{ item.q | jsonify }},
      "acceptedAnswer": { "@type": "Answer", "text": {{ item.a | markdownify | strip_html | strip | jsonify }} }
    }{%- unless forloop.last -%},{%- endunless -%}
    {%- endfor -%}
  ]
}
</script>
