/* URL prefill for the main order form (?city=&service=). Shared by the browser (window.CADPrefill) and tests (require).
 * Values are plain text only. Unknown or unsafe params come back empty so the form is left alone. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.CADPrefill = m;
})(typeof self !== 'undefined' ? self : this, function () {
  // Friendly slugs and the exact internal service keys the form offers. Legacy delivery-only / pickup-only are not offered.
  const SERVICES = {
    delivery: 'pickup_delivery',
    'pickup-delivery': 'pickup_delivery',
    pickup_delivery: 'pickup_delivery',
    installation: 'install_only',
    'install-only': 'install_only',
    install_only: 'install_only',
    'delivery-installation': 'delivery_install',
    'delivery-and-installation': 'delivery_install',
    'delivery-install': 'delivery_install',
    delivery_install: 'delivery_install',
    crating: 'crating_shipping',
    shipping: 'crating_shipping',
    'crating-shipping': 'crating_shipping',
    crating_shipping: 'crating_shipping',
  };
  // Names that are not plain Title Case of the slug.
  const CITY_NAMES = {
    'la-jolla': 'La Jolla',
    'rancho-santa-fe': 'Rancho Santa Fe',
    'carmel-by-the-sea': 'Carmel-by-the-Sea',
    'corona-del-mar': 'Corona del Mar',
    'st-helena': 'St. Helena',
    'saint-helena': 'St. Helena',
  };
  const SMALL = { by: 1, the: 1, of: 1, del: 1, de: 1, da: 1, and: 1 };

  function serviceFromParam(raw) {
    const s = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!s || s.length > 60 || /[^a-z0-9_-]/.test(s)) return '';
    return SERVICES[s] || SERVICES[s.replace(/_/g, '-')] || '';
  }

  function titleSlug(slug) {
    return slug.split('-').map((w, i) => {
      if (w === 'st') return 'St.';
      if (i > 0 && SMALL[w]) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
  }

  function cityFromParam(raw) {
    let s = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!s || s.length > 80) return '';
    s = s.replace(/[_\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)) return '';
    const name = CITY_NAMES[s] || titleSlug(s);
    if (!/^[A-Za-z0-9][A-Za-z0-9 .'-]*$/.test(name)) return '';
    return name;
  }

  function read(search) {
    let qs;
    try { qs = new URLSearchParams(String(search || '').replace(/^\?/, '')); } catch (_) { return { city: '', service: '' }; }
    return { city: cityFromParam(qs.get('city')), service: serviceFromParam(qs.get('service')) };
  }

  return { serviceFromParam, cityFromParam, read, SERVICES, CITY_NAMES };
});
