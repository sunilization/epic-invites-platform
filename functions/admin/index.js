import { adminScriptName } from '../lib/admin-script.generated.js';

const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>EPIC INVITES · Administration</title>
<link rel="stylesheet" href="/admin/assets/admin.css">
<header><a href="/admin/">EPIC INVITES</a><span>Administration</span><a id="logout" href="/cdn-cgi/access/logout">Sign out</a></header>
<div class="layout">
<nav aria-label="Admin sections">
<button data-section="overview" aria-current="page">Overview</button>
<button data-section="templates">Templates</button>
<button data-section="categories">Categories</button>
<button data-section="pricing">Pricing</button>
<button data-section="orders">Customer orders</button>
<button data-section="downloads">Download activity</button>
<button data-section="settings">Website settings</button>
<button data-section="business">Business &amp; Support</button>
<button data-section="grievances">Grievances</button>
<button data-section="suggestions" hidden>Suggestions</button>
<button data-section="audit">Admin activity</button>
</nav>
<main>
<p id="status" role="status">Loading catalog…</p>
<section id="content" aria-labelledby="heading"><h1 id="heading">Overview</h1></section>
</main>
</div>
<script defer src="/admin/assets/${adminScriptName}"></script>
</html>
`;

export function onRequestGet() {
  return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
