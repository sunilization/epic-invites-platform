(() => {
  const production = 'epicinvites.co.in';
  const previewHosts = ['admin-management.epic-invites-platform.pages.dev','codex-premium-public.epic-invites-platform.pages.dev'];
  const preview = previewHosts.includes(location.hostname);
  if (!(location.hostname === production || preview) || location.protocol !== 'https:' ||
      !['/', '/index.html'].includes(location.pathname) || location.search) return;

  const key = 'epic-catalog-analytics-v1';
  const panel = document.getElementById('analyticsPreferences');
  const button = document.getElementById('analyticsSettings');
  let choice;
  try { choice = localStorage.getItem(key); } catch { return; }
  let attached = false;
  let eligible = false;
  const publicPage = () => ['homePage', 'collectionPage'].includes(history.state?.page) &&
    ['', '#home', '#collection'].includes(location.hash);
  let sensitiveDocument = !publicPage();

  function start() {
    if (attached || !eligible || sensitiveDocument || !publicPage() || choice !== 'allow') return;
    document.getElementById('editorPage').remove();
    attached = true;
    window.clarity = function () { (window.clarity.q ||= []).push(arguments); };
    window.clarity('consentv2', { analytics_Storage: 'granted', ad_Storage: 'denied' });
    const tag = document.createElement('script');
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.src = 'https://www.clarity.ms/tag/zryxes1ieq';
    document.head.append(tag);
  }

  function refresh() {
    button.hidden = !eligible || !publicPage();
    if (button.hidden) panel.hidden = true;
    start();
  }

  function save(next) {
    try { localStorage.setItem(key, next); } catch { return; }
    choice = next;
    panel.hidden = true;
    if (next === 'deny' && attached) {
      // ConsentV2 alone permits cookieless measurement, so also leave this document.
      window.clarity('consentv2', { analytics_Storage: 'denied', ad_Storage: 'denied' });
      for (const name of ['_clck', '_clsk']) {
        document.cookie = name + '=; Max-Age=0; Path=/; Secure; SameSite=Lax';
        document.cookie = name + '=; Max-Age=0; Path=/; Domain=' + location.hostname + '; Secure; SameSite=Lax';
      }
      location.reload();
      return;
    }
    start();
  }

  button.onclick = () => { panel.hidden = !panel.hidden; };
  document.getElementById('analyticsAllow').onclick = () => save('allow');
  document.getElementById('analyticsDeny').onclick = () => save('deny');
  addEventListener('storage', event => {
    if (event.key === key && choice !== event.newValue) location.reload();
  });
  window.epicCatalogAnalytics = {
    get attached() { return attached; },
    enter(page, state, push) {
      if (page === 'editorPage') {
        sensitiveDocument = true;
        if (attached) {
          if (push) history.pushState(state, '', '#editor');
          location.reload();
          return false;
        }
      }
      return true;
    },
    refresh,
    catalog(catalog) {
      const inlinePayment = catalog.templates.some(({published}) => published.kind === 'uploaded' && !published.free) &&
        (catalog.liveCheckout || catalog.liveCheckoutRecovery || catalog.testCheckout || catalog.testCheckoutRecovery);
      eligible = Boolean(!inlinePayment && (preview ? catalog.policyPreview : catalog.clarityPolicyReady));
      if (attached && !eligible) {
        location.reload();
        return false;
      }
      refresh();
      return true;
    },
  };
})();
