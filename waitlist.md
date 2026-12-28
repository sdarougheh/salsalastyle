---
layout: page
title: Waiting list
noindex: true
---

<h3>You're on the waiting list</h3>

<p>
Thank you. Please don't pay anything yet. If a spot opens, we'll email you with the payment details.
</p>

<p>
We've also sent you an email about this. If you can't find it in a few minutes, please check your spam folder.
</p>

<p id="otherIdeas">
Want to start dancing anyway? Have a look at our <a href="/beginner/">beginners course</a>
or our <a href="/#events">other events</a>.
</p>
<script>
// Only for events: someone waiting for a class (?class=1) needs no beginners tip.
if (new URLSearchParams(window.location.search).get('class')) document.getElementById('otherIdeas').hidden = true;
</script>
