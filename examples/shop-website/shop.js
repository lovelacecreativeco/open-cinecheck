// A whole small shop on somebody else's website, over the Open CineCheck API (opencinecheck.com/docs/developers/shop-api). No library, no server.
// The cart, the order and the session are tokens: they are kept in this browser and sent in a header.
const { api, key } = window.SHOP;
const $ = (id) => document.getElementById(id);
const keep = (name, value) => (value ? localStorage.setItem(name, value) : localStorage.removeItem(name));
const kept = (name) => localStorage.getItem(name) ?? undefined;
const say = (words) => { $('say').textContent = words; };
const money = (cents, currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
const here = location.origin + location.pathname;
/** Text goes in as text, never as HTML: names and words come from the shop. */
const el = (tag, props = {}, ...inside) => { const e = Object.assign(document.createElement(tag), props); e.append(...inside); return e; };

/** One request. A refusal comes back as an Error with the shop's own words, ready to show. */
async function ask(method, path, body) {
	const headers = { authorization: `Bearer ${key}` };
	for (const [name, value] of [['x-cart', kept('cart')], ['x-order', kept('order')], ['x-session', kept('session')]]) if (value) headers[name] = value;
	if (body) headers['content-type'] = 'application/json';
	const res = await fetch(api + path, { method, headers, body: body && JSON.stringify(body) });
	const answer = await res.json();
	if (res.ok) return answer;
	const { code, message } = answer.error;
	if (code === 'no_cart') keep('cart');
	if (code === 'signed_out') { keep('session'); showMe(); }
	throw Object.assign(new Error(message), { code });
}
/** Do something a button asked for, and show what went wrong when it did. The button waits meanwhile. */
async function doing(button, work) {
	if (button) button.disabled = true;
	say('');
	try { await work(); } catch (e) { say(e.code ? e.message : 'We can’t reach the shop right now. Try again in a minute.'); } finally { if (button) button.disabled = false; }
}

let shop, next = 0, cart = null, asked = 0;

async function showProducts(more) {
	const mine = ++asked;
	if (!more) { next = 0; $('products').replaceChildren(); }
	const q = new URLSearchParams({ limit: 12, after: next });
	const { from, to } = $('dates').elements;
	if (from.value && to.value) { q.set('from', from.value); q.set('to', to.value); }
	const list = await ask('GET', `/shop/products?${q}`);
	if (mine !== asked) return; // days were picked meanwhile: that newer answer is the list
	next = list.next_after;
	$('more').hidden = !next;
	for (const p of list.data) {
		const add = el('button', { type: 'button', textContent: 'Add' });
		add.setAttribute('aria-label', `Add ${p.name}`);
		add.disabled = p.free === 0 || p.day_cents === null;
		add.onclick = () => doing(add, () => change(p.key, (cart?.items.find((i) => i.key === p.key)?.qty ?? 0) + 1));
		const words = [p.day_cents === null ? 'Ask us for a price' : `${money(p.day_cents, p.currency)} a day`, p.free === null ? '' : p.free ? `${p.free} free` : 'None free'].filter(Boolean).join(' · ');
		const pic = p.pictures[0] && el('img', { src: p.pictures[0].url, alt: p.pictures[0].alt, loading: 'lazy' });
		$('products').append(el('li', {}, ...(pic ? [pic] : []), el('span', {}, el('strong', { textContent: p.name }), el('br'), words), add));
	}
}

/** Put this many of one thing in the cart, making the cart when there is none yet. */
async function change(item, qty) {
	const { from, to } = $('dates').elements, body = { items: [{ key: item, qty }] };
	if (from.value && to.value) Object.assign(body, { from: from.value, to: to.value });
	if (kept('cart')) cart = await ask('PATCH', '/shop/cart', body);
	else { cart = await ask('POST', '/shop/cart', body); keep('cart', cart.token); }
	showCart();
}
function showCart() {
	$('cart').replaceChildren(...(cart?.items ?? []).map((i) => {
		const out = el('button', { type: 'button', textContent: 'Remove' });
		out.setAttribute('aria-label', `Remove ${i.name}`);
		out.onclick = () => doing(out, () => change(i.key, 0));
		return el('li', {}, el('span', {}, `${i.qty} × ${i.name}`), i.amount_cents === null || !cart.price ? '' : money(i.amount_cents, cart.price.currency), out);
	}));
	const price = $('checkout').elements.insurance.value === 'waiver' ? cart?.price_with_waiver : cart?.price;
	$('total').textContent = !cart?.items.length ? 'Nothing yet.' : price ? `${price.days}: ${money(price.total_cents, price.currency)} with tax. ${price.deposit_cents ? `Now: ${money(price.deposit_cents, price.currency)}.` : ''}` : (cart.problem ?? '');
	$('checkout').hidden = !cart?.ready;
}

const STATE = { requested: 'We look at it first and get back to you.', confirmed: 'It is booked.', let_go: 'The deposit wasn’t paid in time, so the gear is free again. Order it once more if you still want it.', paid_late: 'Your payment came after the gear was let go. We will call you.', cancelled: 'It was cancelled.', done: 'It is back. Thank you!' };
function showOrder(o) {
	$('order').hidden = false;
	$('confirm').hidden = true;
	$('order-words').textContent = `Order ${o.number}. ${STATE[o.state]}${o.pay_by ? ` Pay the deposit before ${new Date(o.pay_by).toLocaleTimeString(undefined, { timeStyle: 'short' })}: we keep the gear for you until then.` : ''}`;
	$('pay').hidden = !o.pay_url;
	if (o.pay_url) $('pay').href = o.pay_url;
}
/** What came of placing or confirming an order. */
function placed(r) {
	say(r.message);
	if (r.state === 'placed') { keep('order', r.order_token); keep('cart'); cart = null; showCart(); showOrder(r.order); }
}

async function showMe() {
	$('mine').hidden = !shop.sign_in;
	const inside = !!kept('session');
	$('sign-in').hidden = inside;
	$('sign-out').hidden = !inside;
	$('rentals').replaceChildren();
	$('who').textContent = '';
	if (!inside) return;
	const me = await ask('GET', '/shop/me'), { data } = await ask('GET', '/shop/me/rentals');
	$('who').textContent = `Signed in as ${me.name}`;
	const f = $('checkout').elements;
	f.name.value = me.name; f.email.value = me.email; f.phone.value = me.phone;
	$('rentals').replaceChildren(...data.map((r) => el('li', {}, el('span', {}, `${new Date(r.pickup_at).toLocaleDateString()}: ${r.gear.map((g) => `${g.qty} × ${g.name}`).join(', ')}`), r.status)));
}

$('dates').onsubmit = (e) => { e.preventDefault(); doing(e.submitter, async () => { await showProducts(); if (cart?.items.length) { const f = $('dates').elements; cart = await ask('PATCH', '/shop/cart', { from: f.from.value, to: f.to.value }); showCart(); } }); };
$('more').onclick = (e) => doing(e.target, () => showProducts(true));
$('checkout').onchange = showCart;
$('checkout').onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); doing(e.submitter, async () => placed(await ask('POST', '/shop/checkout', { ...Object.fromEntries(f), return_to: here }))); };
$('sign-in').onsubmit = (e) => { e.preventDefault(); const email = new FormData(e.target).get('email'); doing(e.submitter, async () => say((await ask('POST', '/shop/sign-in', { email, return_to: here })).message)); };
$('sign-out').onclick = (e) => doing(e.target, async () => { await ask('DELETE', '/shop/session'); keep('session'); await showMe(); });

// An emailed link opened this page: a code to sign in with, or an order to confirm. It is taken out of the address at once.
const came = new URLSearchParams(location.search), code = came.get('code'), confirm = came.get('confirm');
if (code || confirm) history.replaceState(null, '', location.pathname);

doing(null, async () => {
	shop = await ask('GET', '/shop/info');
	document.title = $('name').textContent = shop.name;
	$('waiver').textContent = shop.insurance.waiver_label;
	$('own').hidden = !shop.insurance.own_certificate;
	const { from, to } = $('dates').elements;
	from.min = to.min = shop.today;
	if (code) keep('session', (await ask('POST', '/shop/session', { code })).token);
	if (confirm) {
		// Behind a button: some mail programs open every link by themselves.
		$('order').hidden = $('confirm').hidden = false;
		$('order-words').textContent = 'Press the button to book it.';
		$('confirm').onclick = (e) => doing(e.target, async () => placed(await ask('POST', '/shop/confirm', { code: confirm })));
	}
	if (!shop.open) say('Nothing can be booked online right now.');
	if (kept('cart')) cart = await ask('GET', '/shop/cart').catch(() => null);
	if (cart) { from.value = cart.from ?? ''; to.value = cart.to ?? ''; }
	showCart();
	if (kept('order') && !confirm) showOrder(await ask('GET', '/shop/order'));
	await showProducts();
	await showMe();
});
