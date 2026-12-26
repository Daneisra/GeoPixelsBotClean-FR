const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ghostpixel-bot-clean.user.js"), "utf8");
const settingsKey = "ghostpixel_clean_settings";
const flush = () => new Promise(setImmediate);

async function fixture({
	pixels = 20, energy = 10, capacity = 10, settings = {}, bridge = true,
	balance = 50, rate = 15, palette = [0xFFFFFF], template, ledger, allow = true,
	templateWidth = pixels, topLeft = { x: 0, y: 0 }, decodedTiles, initialAccountStatus = 200,
	base = 'let Colors = ["#FFFFFF", "#000000", "#00000000"];',
	nativeColors = palette, nativeProfile, formatAccountColors = (colors) => colors,
	activeEvent = 0, eventEnergy, nativeNotice = true,
} = {}) {
	const nodes = new Map();
	const timers = new Map();
	const requests = [];
	const sent = [];
	const tileReads = [];
	const purchases = [];
	let accountReads = 0;
	const confirmations = [];
	const notifications = [];
	const painted = new Map();
	const windowEvents = new Map();
	const activeLocks = new Set();
	const account = { energy, capacity, balance, colors: [...palette], paintResponses: [], purchaseResponses: [], status: initialAccountStatus, date: null, tick: 1, rate, eventEnergy };
	account.formatColors = formatAccountColors;
	const tariffs = { FasterRecharge: 500, EnergyCapacity: 50, Energy: 10, ExtraColor: 100 };
	const shop = new Map([
		["FasterRechargeInput", () => tariffs.FasterRecharge + " Pixels / -1s (cap at 15s)"],
		["EnergyCapacityInput", () => tariffs.EnergyCapacity + " Pixels / +5 max"],
		["EnergyInput", () => tariffs.Energy + " Pixels / +20 energy"],
		["ExtraColorInput", () => tariffs.ExtraColor + " Pixels / Any hex color allowed"],
	]);
	let activeRequests = 0;
	let maxActiveRequests = 0;
	let nextTimer = 0;
	let now = Date.now();

	class Storage {
		constructor() { this.data = new Map(); }
		getItem(key) {
			if (this.purchaseReadError && key.includes("_purchases_")) throw new Error("Stockage illisible");
			return this.data.get(key) ?? null;
		}
		setItem(key, value) {
			if (this.purchaseWriteError && key.includes("_purchases_")) throw new Error("Stockage plein");
			this.data.set(key, String(value));
		}
	}
	const storage = new Storage();
	storage.setItem(settingsKey, JSON.stringify(settings));
	if (ledger) storage.setItem(settingsKey + "_purchases_7", ledger);

	function createElement(tag) {
		if (tag === "canvas" && decodedTiles) {
			let tile;
			return { getContext: () => ({
				translate() {}, scale() {},
				drawImage(image) { tile = decodedTiles.get(image.tile); },
				getImageData: () => ({ data: tile }),
			}) };
		}
		return {
			tag, value: "", dataset: {}, style: { setProperty() {} }, classList: { toggle() {} },
			events: {},
			setAttribute() {},
			addEventListener(name, listener) { this.events[name] = listener; },
			getBoundingClientRect: () => ({ width: 320, height: 460, top: 10, left: 10 }),
			querySelector(selector) {
				if (!nodes.has(selector)) nodes.set(selector, createElement("div"));
				return nodes.get(selector);
			},
			append() {},
			appendChild() {},
			remove() {},
		};
	}

	function reply(status = 200, data = {}, headers = {}) {
		return {
			ok: status >= 200 && status < 300,
			status,
			headers: { get: (key) => headers[key] ?? null },
			json: async () => data,
			text: async () => typeof data === "string" ? data : JSON.stringify(data),
			clone: () => reply(status, data, headers),
		};
	}

	async function fetch(url, init) {
		if (url === "https://geopixels.net/js/index.js?c=4") return reply(200, base);
		const body = JSON.parse(init.body);
		if (url === "/GetUserData") {
			accountReads++;
			const response = reply(account.status, account.responseBody ?? {
				energy: account.reportedEnergy ?? account.energy, maxEnergy: account.capacity, checkedTick: account.tick,
				energyRate: account.rate, pixels: account.balance * 5, colors: account.formatColors(account.colors), id: account.id ?? 7,
				eventEnergy: account.eventEnergy,
			}, { Date: account.date, "Retry-After": account.readRetryAfter });
			await account.delayedReads?.shift();
			return response;
		}
		if (url === "/GetPixelsCached") {
			tileReads.push(body.Tiles);
			if (account.tileStatus) return reply(account.tileStatus, {}, { "Retry-After": account.tileRetryAfter });
			if (account.readTiles) return reply(200, account.readTiles(body.Tiles));
			const tiles = Object.fromEntries(body.Tiles.map(({ x, y }) => [
				x + "_" + y,
				{ Type: "delta", Pixels: Array.from({ length: Math.max(0, Math.min(1000, pixels - x)) },
					(_, offset) => painted.get((x + offset) + "," + y) ?? [x + offset, y, -1]) },
			]));
			return reply(200, { ServerTimestamp: 1, Tiles: tiles });
		}
		if (url === "/MakePurchase") {
			assert.ok(init.signal instanceof AbortSignal);
			const { type, amount } = body;
			purchases.push({ type, amount });
			const response = account.purchaseResponses.shift() ?? {};
			if (response.change) response.change(account);
			if (!response.status && !response.throws && !response.noEffect) {
				const cost = type === "ExtraColor" && account.colors.length < 34 ? 0 : tariffs[type];
				assert.ok(account.balance >= cost);
				account.balance -= cost;
				if (type === "FasterRecharge") account.rate--;
				if (type === "EnergyCapacity") account.capacity += 5;
				if (type === "Energy") account.energy += 20;
				if (type === "ExtraColor") account.colors.push(amount);
			}
			if (response.throws) throw new TypeError("connection interrupted during purchase");
			return reply(response.status, response.text, response.headers);
		}
		assert.equal(url, "/PlacePixels");
		assert.ok(init.signal instanceof AbortSignal);
		const batch = body.Pixels;
		sent.push(batch.map(({ GridX, GridY }) => [GridX, GridY]));
		requests.push(batch.length);
		activeRequests++;
		maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
		try {
			const outcome = account.paintResponses.shift() ?? {};
			if (outcome.wait) await outcome.wait;
			if (outcome.applied || !outcome.status && !outcome.throws) {
				assert.ok(batch.length > 0 && batch.length <= account.energy);
				account.energy -= batch.length;
				for (const { GridX, GridY, Color } of batch) painted.set(GridX + "," + GridY, [GridX, GridY, Color]);
			}
			if (outcome.throws) throw new TypeError("connection interrupted");
			return reply(outcome.status, outcome.text ?? "Ok", outcome.headers);
		} finally {
			activeRequests--;
		}
	}

	const context = vm.createContext({
		console: { log() {}, warn() {}, error() {} },
		URL, AbortSignal, Event: class { constructor(type) { this.type = type; } }, fetch, Storage, localStorage: storage,
		Date: class extends Date { static now() { return now; } },
		Image: class {
			naturalWidth = 1000;
			naturalHeight = 1000;
			set src(value) { this.tile = value.split(",")[1]; this.onload(); }
		},
		location: new URL("https://geopixels.net/"),
		innerWidth: 1000, innerHeight: 700,
		addEventListener(type, listener) { windowEvents.set(type, listener); },
		dispatchEvent(event) { windowEvents.get(event.type)?.(event); },
		setInterval() { return 1; },
		clearInterval() {},
		setTimeout(callback, ms) {
			if (ms === 0) { queueMicrotask(callback); return 0; }
			if (ms === 500) return 0; // Le chargement asynchrone de la carte est hors de ce test.
			timers.set(++nextTimer, { callback, ms });
			return nextTimer;
		},
		clearTimeout: (id) => timers.delete(id),
		GM_notification: (notification) => notifications.push(notification),
		navigator: { locks: { request: async (name, _options, task) => {
			if (activeLocks.has(name)) return task(null);
			activeLocks.add(name);
			try { return await task({}); } finally { activeLocks.delete(name); }
		} } },
		confirm(message) { confirmations.push(message); return allow; },
		userID: 7, tokenUser: "local-fixture", subject: "local-fixture",
		currentEnergy: energy, maxEnergy: capacity, energyRate: account.rate,
		Colors: nativeColors, userData: nativeProfile, activeEvent, serverEvents: [{ id: 2, name: "Christmas" }],
		ghostImageOriginalData: { width: templateWidth, data: template ?? new Uint8Array(pixels * 4).fill(255) },
		ghostImageTopLeft: topLeft,
	});
	context.window = context;
	context.document = {
		readyState: "complete", createElement,
		scripts: [{ src: "https://geopixels.net/js/index.js?c=4" }],
		getElementById(id) {
			if (id === "freeColorNotice") return nativeNotice ? {
				textContent: account.colors.length < 34 ? "Your next " + (34 - account.colors.length) + " colors are free" : "",
				classList: { contains: () => account.colors.length >= 34 },
			} : {};
			const quote = shop.get(id);
			if (quote) return { parentElement: { parentElement: { children: [{ textContent: quote() }] } } };
		},
		body: { appendChild() {} },
		head: {
			appendChild(element) {
				if (bridge && element.tag === "script") vm.runInContext(element.textContent, context);
			},
		},
	};
	vm.runInContext(source, context);
	await flush();

	return {
		account, requests, sent, tileReads, purchases, confirmations, notifications, storage, painted, shop, tariffs,
		bot: context.ghostBot,
		maxActiveRequests: () => maxActiveRequests,
		node: (name) => nodes.get("#gpc-" + name),
		setTemplate(data) { context.ghostImageOriginalData = { width: templateWidth, data }; },
		accountReads: () => accountReads,
		async nativeRead() {
			now++;
			const response = await context.fetch("/GetUserData", { method: "POST",
				body: JSON.stringify({ userId: context.userID, token: context.tokenUser }), signal: AbortSignal.timeout(1000) });
			if (response.ok) {
				const profile = await response.json();
				if (profile && profile.id === context.userID) context.userData = profile;
			}
			await flush();
		},
		async nativeBuy(type, amount) {
			await context.fetch("/MakePurchase", { method: "POST", body: JSON.stringify({ type, amount }),
				signal: AbortSignal.timeout(1000) });
			await this.nativeRead();
		},
		async triggerPagePurchase() {
			context.dispatchEvent({ type: "gpc-account-purchase" });
			void this.nativeRead();
			await flush();
		},
		setActiveEvent(id) { context.activeEvent = id; },
		setAccountId(id) { context.userID = id; account.id = id; },
		holdPurchaseLock() {
			const key = settingsKey + "_purchases_7";
			activeLocks.add(key);
			return () => activeLocks.delete(key);
		},
		setNativeColors(colors) { context.Colors = colors; },
		logout() { context.tokenUser = ""; },
		changeSession() { context.tokenUser = "fixture-new-session"; },
		elapse(ms) { now += ms; },
		async advance(expectedMs) {
			assert.equal(timers.size, 1);
			const [[id, { callback, ms }]] = timers;
			assert.equal(ms, expectedMs);
			timers.delete(id);
			now += ms;
			callback();
			await flush();
		},
	};
}

const sizes = (session, ...expected) => assert.deepEqual(session.requests, expected);

test("les salves par défaut attendent la pleine capacité, y compris après une augmentation", async () => {
	const s = await fixture({ energy: 9, pixels: 15, settings: { minimized: true } });
	assert.equal(s.bot.version, "1.1.20");
	assert.equal(s.bot.settings().energyMode, "salvos");
	assert.equal(s.bot.settings().minimized, true);
	const run = s.bot.start();
	await flush();
	sizes(s);
	assert.equal(s.node("energy").textContent, "9 / 10");
	assert.equal(s.node("energy-threshold").textContent, 10);
	s.account.energy = 10;
	s.account.capacity = 12;
	await s.advance(15000);
	sizes(s);
	assert.equal(s.node("energy-threshold").textContent, 12);
	s.account.energy = 12;
	await s.advance(30000);
	sizes(s, 12);
	assert.equal(s.node("salvo-state").textContent, "Attente de la reprise");
	s.account.energy = 1;
	await s.advance(1200);
	sizes(s, 12);
	assert.equal(s.node("next-batch").textContent, "En attente de recharge");
	assert.match(s.node("message").textContent, /prochain groupe attend la recharge/i);
	s.account.energy = 12;
	await s.advance(60000);
	await run;
	sizes(s, 12, 3);
	assert.equal(s.notifications.length, 1);
	assert.equal(s.node("count").textContent, "15 / 15");
});

test("le budget de la salve reste fixe malgré la recharge et préserve la réserve", async () => {
	const s = await fixture({ energy: 7, pixels: 8, settings: {
		startEnergyUnit: "absolute", startEnergyThreshold: 7, resumeEnergyThreshold: 50,
		energyReserve: 2, maxBatchSize: 3,
	} });
	const run = s.bot.start();
	await flush();
	sizes(s, 3);
	assert.equal(s.node("salvo-state").textContent, "Salve en cours");
	assert.equal(s.node("next-batch").textContent, 2);
	s.account.energy = 5;
	await s.advance(1200);
	sizes(s, 3, 2);
	assert.equal(s.account.energy, 3);
	await s.advance(1200);
	sizes(s, 3, 2);
	assert.equal(s.node("energy-threshold").textContent, 5);
	s.account.energy = 5;
	await s.advance(30000);
	await run;
	sizes(s, 3, 2, 3);
	assert.equal(s.account.energy, 2);
});

test("le mode Continu conserve les petits envois et les réglages sont sauvegardés", async () => {
	const s = await fixture({ energy: 0, pixels: 2, bridge: false });
	const mode = s.node("energy-mode");
	mode.value = "continuous";
	mode.events.change();
	const reserve = s.node("energy-reserve");
	reserve.value = "1";
	reserve.events.change();
	const saved = JSON.parse(s.storage.getItem(settingsKey));
	assert.equal(saved.energyMode, "continuous");
	assert.equal(saved.energyReserve, 1);
	assert.equal(s.node("energy-start-value").disabled, true);
	const run = s.bot.start();
	await flush();
	sizes(s);
	s.account.energy = 2;
	await s.advance(30000);
	sizes(s, 1);
	s.account.energy = 2;
	await s.advance(1200);
	await run;
	sizes(s, 1, 1);
});

test("le plafond de transport s’applique même avec un groupe automatique", async () => {
	const s = await fixture({ energy: 5001, capacity: 5001, pixels: 5001 });
	const run = s.bot.start();
	await flush();
	sizes(s, 5000);
	await s.advance(1200);
	await run;
	sizes(s, 5000, 1);
});

test("une limitation HTTP est respectée et un résultat incertain impose une resynchronisation", async () => {
	const s = await fixture({ energy: 4, capacity: 4, pixels: 4, settings: { maxBatchSize: 2 } });
	let release;
	const blocked = new Promise((resolve) => { release = resolve; });
	s.account.paintResponses.push(
		{ wait: blocked, status: 429, headers: { "Retry-After": "20" } },
		{ throws: true, applied: true },
	);
	const run = s.bot.start();
	await flush();
	await s.bot.start();
	sizes(s, 2);
	release();
	await flush();
	await s.advance(20000);
	await run;
	sizes(s, 2, 2);
	assert.equal(s.maxActiveRequests(), 1);
	assert.match(s.node("message").textContent, /résultat de l’envoi incertain/i);
	s.account.energy = 4;
	await s.bot.start();
	sizes(s, 2, 2, 2);
	assert.equal(s.node("count").textContent, "4 / 4");
});

test("une lecture refusée ou absente empêche de peindre avec le cache de la page", async () => {
	const s = await fixture({ energy: 10, capacity: 10 });
	s.account.status = 429;
	s.account.readRetryAfter = "25";
	const run = s.bot.start();
	await flush();
	sizes(s);
	s.account.status = 401;
	await s.advance(25000);
	await run;
	sizes(s);
	assert.equal(s.node("status").textContent, "Erreur");
});

test("un groupe trop volumineux ou une erreur serveur arrête les envois", async () => {
	const oversized = await fixture();
	oversized.account.paintResponses.push({ status: 413 });
	await oversized.bot.start();
	sizes(oversized, 10);
	assert.match(oversized.node("message").textContent, /réduisez la taille/i);

	const unavailable = await fixture({ bridge: false });
	unavailable.account.paintResponses.push({ status: 503 });
	await unavailable.bot.start();
	sizes(unavailable, 10);
	assert.match(unavailable.node("message").textContent, /résultat de l’envoi incertain/i);
});

test("un refus pour manque d’énergie ferme la salve et attend le seuil de reprise", async () => {
	const s = await fixture({ pixels: 4, settings: { resumeEnergyThreshold: 80 } });
	s.account.paintResponses.push({ status: 403, text: "Not enough energy" });
	const run = s.bot.start();
	await flush();
	sizes(s, 4);
	assert.equal(s.node("energy-threshold").textContent, 8);
	s.account.energy = 1;
	await s.advance(15000);
	sizes(s, 4);
	s.bot.stop();
	await run;
	assert.equal(s.node("status").textContent, "Arrêté");
});

test("la recharge estimée utilise l’heure de la réponse du serveur quand elle est disponible", async () => {
	const s = await fixture({ energy: 2, capacity: 10, pixels: 2 });
	s.account.tick = 100;
	const run = s.bot.start();
	await flush();
	sizes(s);
	s.account.date = new Date(220000).toUTCString();
	s.account.reportedEnergy = 2;
	s.account.energy = 10;
	await s.advance(60000);
	await run;
	sizes(s, 2);
});

test("un seuil en pourcentage s’arrondit à l’unité supérieure sans ajouter d’unité à un seuil exact", async () => {
	const s = await fixture({ energy: 7, capacity: 100, pixels: 2, settings: { startEnergyThreshold: 7 } });
	await s.bot.start();
	sizes(s, 2);
	const rounded = await fixture({ energy: 7, capacity: 101, pixels: 2, settings: { startEnergyThreshold: 7 } });
	const run = rounded.bot.start();
	await flush();
	sizes(rounded);
	assert.equal(rounded.node("energy-threshold").textContent, 8);
	rounded.bot.stop();
	await run;
});

const automatic = (enabled, overrides = {}) => ({
	policy: "unlimited", reserve: 0, limit: 0, enabled, accountId: 7, ...overrides,
});
const purchaseLedger = (session) => JSON.parse(session.storage.getItem(settingsKey + "_purchases_7"));

// Les tests v1.1.17 à v1.1.19 qui envoyaient des achats simulés ont été exécutés sur
// la base 93cdbb8. Les tests de ce périmètre qualifient maintenant le conseil local,
// l'observation d'achats natifs simulés et les journaux hérités.
const historicalCapacity = (overrides = {}) => ({
	type: "EnergyCapacity", amount: 1, before: 1285, balance: 294 * 5, cost: 50, ...overrides,
});
const indeterminateCapacity = () => ({
	...historicalCapacity(), resolution: "indeterminate", resolvedAt: 123,
	observation: { balance: 810 * 5, expectedBalance: 244 * 5, expected: 1290, observed: 1290, status: 200, observedAt: 100 },
});
const journalFor = (pending = null, overrides = {}) => JSON.stringify({ spent: 15350, pending, ...overrides });
const diagnose = async (session) => {
	const reads = session.accountReads();
	const tiles = session.tileReads.length;
	const requests = session.purchases.length;
	const journal = session.storage.getItem(settingsKey + "_purchases_7");
	const config = session.storage.getItem(settingsKey);
	const result = await session.bot.purchaseDebug();
	assert.equal(session.accountReads(), reads, "Le diagnostic ne relit pas le serveur.");
	assert.equal(session.tileReads.length, tiles, "Le diagnostic ne synchronise pas la carte.");
	assert.equal(session.purchases.length, requests, "Le diagnostic n’envoie aucun achat.");
	assert.equal(session.storage.getItem(settingsKey + "_purchases_7"), journal, "Le diagnostic ne modifie pas le journal.");
	assert.equal(session.storage.getItem(settingsKey), config, "Le diagnostic ne modifie pas les préférences.");
	return result;
};

test("le cas réel v1.1.19 affiche la capacité 1300 vers 1305 avec 1278 Pixels et aucune transaction", async () => {
	const journal = journalFor(null, { suspended: false, history: [indeterminateCapacity()] });
	const s = await fixture({ energy: 0, capacity: 1300, balance: 1278, ledger: journal,
		settings: { automaticPurchases: automatic(["EnergyCapacity"], { reserve: 0 }) } });
	const view = await diagnose(s);
	assert.equal(view.balance, 1278);
	assert.equal(view.spent, 15350);
	assert.equal(view.uncertain, 50);
	assert.equal(view.pending, false);
	assert.equal(view.proposal.before, 1300);
	assert.equal(view.proposal.cost, 50);
	assert.match(view.next, /1\s300 → 1\s305/);
	assert.match(s.node("auto-module").textContent, /peinture inactive/);
	assert.match(s.node("auto-authorization").textContent, /enregistrée/);
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	assert.equal(s.bot.settings().automaticPurchases.historicalAccountId, 7);
	assert.equal(JSON.parse(s.storage.getItem(settingsKey)).automaticPurchases.accountId, null);
	assert.match(s.node("auto-checked").textContent, /\d/);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	assert.deepEqual(s.purchases, []);
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	assert.match(s.node("auto-module").textContent, /peinture en cours/);
	s.bot.stop();
	await run;
});

test("une autorisation historique absente ne déclenche aucun achat et reste modifiable en préférences", async () => {
	const s = await fixture({ balance: 100, settings: { automaticPurchases: automatic(["EnergyCapacity"], { accountId: null }) } });
	const view = await diagnose(s);
	assert.match(view.authorization, /Absente/);
	assert.equal(view.proposal.cost, 50);
	s.node("auto-authorize").events.click();
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	assert.equal(s.confirmations.length, 0);
	assert.deepEqual(s.purchases, []);
});

test("le conseil respecte les politiques Désactivé, Limité et Illimité", async () => {
	for (const policy of ["off", "limited", "unlimited"]) {
		const s = await fixture({ capacity: 10, balance: 100, settings: { automaticPurchases: automatic(["EnergyCapacity"], { policy, limit: 49 }) } });
		const view = await diagnose(s);
		if (policy === "off") {
			assert.equal(view.proposal, null);
			assert.match(view.reason, /désactivé/i);
		} else {
			assert.equal(view.proposal.cost, 50);
			assert.match(view.reason, policy === "limited" ? /plafond/i : /Achat manuel/);
		}
	}
});

test("la réserve et les 50 Pixels indéterminés sont inclus dans le plafond limité", async () => {
	for (const [reserve, limit, expected] of [[61, 15500, /solde insuffisant/i], [0, 15449, /plafond/i], [0, 15450, /Achat manuel/]]) {
		const s = await fixture({ capacity: 1290, balance: 100, ledger: journalFor(null, { history: [indeterminateCapacity()] }),
			settings: { automaticPurchases: automatic(["EnergyCapacity"], { policy: "limited", reserve, limit }) } });
		const result = await diagnose(s);
		assert.match(result.reason, expected);
		assert.equal(result.uncertain, 50);
	}
});

test("la vitesse, la capacité et la recharge sont évaluées en unités World", async () => {
	for (const [type, cost, target] of [
		["EnergyCapacity", 50, /10 → 15/], ["FasterRecharge", 500, /17 s → 16 s/], ["Energy", 10, /\+20 énergie World/],
	]) {
		const s = await fixture({ capacity: 10, energy: 4, rate: 17, balance: 1000, settings: { automaticPurchases: automatic([type]) } });
		const view = await diagnose(s);
		assert.equal(view.proposal.cost, cost);
		assert.match(view.proposal.target, target);
	}
});

test("la vitesse au minimum est expliquée et l’amélioration suivante reste envisagée", async () => {
	const s = await fixture({ rate: 15, balance: 1000, settings: { automaticPurchases: automatic(["FasterRecharge"]) } });
	assert.match((await diagnose(s)).reason, /minimum/);
	s.node("auto-enabled-EnergyCapacity").checked = true;
	s.node("auto-enabled-EnergyCapacity").events.change();
	await flush();
	assert.equal((await diagnose(s)).proposal.type, "EnergyCapacity");
});

test("les nouveaux tarifs et incréments de la boutique sont lus sans envoyer de commande", async () => {
	const s = await fixture({ energy: 0, capacity: 1300, balance: 1278, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.shop.set("EnergyCapacityInput", () => "75 Pixels / +10 max");
	const view = await diagnose(s);
	assert.equal(view.proposal.cost, 75);
	assert.match(view.proposal.target, /1\s300 → 1\s310/);
	s.shop.set("EnergyCapacityInput", () => "Tarif indisponible");
	assert.match((await diagnose(s)).reason, /non vérifiable/);
});

test("une couleur du modèle est conseillée sans requête de carte et sa gratuité doit être affichée", async () => {
	const s = await fixture({ pixels: 1, balance: 0, template: new Uint8Array([0x12, 0x34, 0x56, 255]),
		settings: { automaticPurchases: automatic(["ExtraColor"]) } });
	const view = await diagnose(s);
	assert.equal(view.proposal.amount, 0x123456);
	assert.equal(view.proposal.cost, 0);
	assert.match(view.reason, /non observé/);
	const missingNotice = await fixture({ pixels: 1, balance: 0, nativeNotice: false,
		template: new Uint8Array([0x12, 0x34, 0x56, 255]), settings: { automaticPurchases: automatic(["ExtraColor"]) } });
	assert.equal((await diagnose(missingNotice)).proposal.cost, 100);
});

test("une couleur déjà détenue ne donne lieu à aucun nouvel achat", async () => {
	const s = await fixture({ palette: [0x123456], pixels: 1, template: new Uint8Array([0x12, 0x34, 0x56, 255]),
		settings: { automaticPurchases: automatic(["ExtraColor"]) } });
	assert.equal((await diagnose(s)).proposal, null);
	assert.match((await s.bot.buyColor("#123456")).reason, /déjà détenue/);
	assert.deepEqual(s.purchases, []);
});

test("le conseil d’une couleur payante respecte la réserve", async () => {
	const palette = [0xFFFFFF, ...Array.from({ length: 33 }, (_, i) => i)];
	const s = await fixture({ pixels: 1, balance: 100, palette,
		template: new Uint8Array([0x12, 0x34, 0x56, 255]), settings: { automaticPurchases: automatic(["ExtraColor"], { reserve: 5 }) } });
	const result = await diagnose(s);
	assert.equal(result.proposal.cost, 100);
	assert.match(result.reason, /solde insuffisant/i);
});

test("un achat natif externe fait évoluer le conseil sans gonfler les dépenses historiques", async () => {
	const s = await fixture({ capacity: 1290, balance: 1278, ledger: journalFor(null, { history: [indeterminateCapacity()] }),
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	await s.nativeBuy("EnergyCapacity", 1);
	const view = await diagnose(s);
	assert.equal(view.proposal.before, 1295);
	assert.equal(view.balance, 1228);
	assert.equal(view.spent, 15350);
	assert.equal(view.uncertain, 50);
	assert.deepEqual(s.purchases, [{ type: "EnergyCapacity", amount: 1 }]);
});

test("une transaction historique favorable sans effet reste en attente après rechargement", async () => {
	const pending = historicalCapacity({ accepted: true, httpStatus: 200 });
	const raw = journalFor(pending);
	const s = await fixture({ capacity: 1285, balance: 294, ledger: raw, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	assert.equal((await diagnose(s)).pending, true);
	await s.node("auto-verify").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	const reloaded = await fixture({ capacity: 1290, balance: 244, ledger: raw });
	await reloaded.node("auto-verify").events.click();
	assert.equal(purchaseLedger(reloaded).spent, 15400);
	assert.equal(purchaseLedger(reloaded).pending, null);
	assert.equal(purchaseLedger(reloaded).history[0].resolution, "confirmed");
	assert.deepEqual(reloaded.purchases, []);
});

test("des gains de Pixels ne sont pas un débit exact et une réponse HTTP 200 permet un rapprochement explicite", async () => {
	const pending = historicalCapacity({ accepted: true });
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journalFor(pending) });
	await s.node("auto-verify").events.click();
	assert.deepEqual(purchaseLedger(s).pending, pending);
	assert.equal(s.node("auto-reconcile").hidden, false);
	await s.node("auto-reconcile").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(purchaseLedger(s).spent, 15400);
	assert.equal(purchaseLedger(s).history[0].resolution, "manual");
	await s.node("auto-reconcile").events.click();
	assert.equal(purchaseLedger(s).spent, 15400);
});

test("une réponse perdue avec débit exact et effet durable exige toujours une confirmation explicite", async () => {
	const pending = historicalCapacity({ httpStatus: 0, accepted: false });
	const s = await fixture({ capacity: 1290, balance: 244, ledger: journalFor(pending) });
	await s.node("auto-verify").events.click();
	assert.equal(purchaseLedger(s).spent, 15350);
	await s.node("auto-reconcile").events.click();
	assert.equal(purchaseLedger(s).spent, 15400);
	assert.equal(purchaseLedger(s).history[0].resolution, "manual");
});

test("une réponse perdue avec solde divergent reste indéterminée", async () => {
	const pending = historicalCapacity({ httpStatus: 0, accepted: false });
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journalFor(pending) });
	await s.node("auto-verify").events.click();
	assert.equal(s.node("auto-reconcile").hidden, true);
	assert.equal(s.node("auto-archive").hidden, false);
	assert.equal(purchaseLedger(s).spent, 15350);
});

test("les refus HTTP connus ne permettent ni confirmation fictive ni archivage", async () => {
	for (const httpStatus of [401, 402, 403, 429, 500]) {
		const pending = historicalCapacity({ httpStatus, accepted: false });
		const raw = journalFor(pending);
		const s = await fixture({ capacity: 1290, balance: 810, ledger: raw });
		await s.node("auto-verify").events.click();
		assert.equal(s.node("auto-reconcile").hidden, true);
		assert.equal(s.node("auto-archive").hidden, true);
		await s.node("auto-archive").events.click();
		assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	}
});

test("une lecture indisponible après un achat natif ne confirme pas une transaction avec le profil périmé", async () => {
	const pending = historicalCapacity({ accepted: true });
	const raw = journalFor(pending);
	const s = await fixture({ capacity: 1290, balance: 244, ledger: raw });
	s.account.status = 503;
	await s.nativeRead();
	await s.node("auto-verify").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	assert.equal(s.node("auto-archive").hidden, true);
	assert.match(s.node("auto-diagnostic").textContent, /HTTP 503/);
});

test("la confirmation manuelle refusée par l’utilisateur conserve l’intégralité du journal", async () => {
	const pending = historicalCapacity({ accepted: true });
	const raw = journalFor(pending, { history: [{ type: "EnergyCapacity", resolution: "confirmed", resolvedAt: 1 }] });
	const s = await fixture({ capacity: 1290, balance: 810, ledger: raw, allow: false });
	await s.node("auto-reconcile").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
});

test("le verrou inter-onglets protège la vérification et le diagnostic signale le conflit", async () => {
	const raw = journalFor(historicalCapacity({ accepted: true }));
	const s = await fixture({ capacity: 1290, balance: 244, ledger: raw });
	const release = s.holdPurchaseLock();
	await s.node("auto-verify").events.click();
	assert.match(s.node("auto-message").textContent, /déjà en cours/);
	assert.match((await diagnose(s)).reason, /conflit inter-onglets/i);
	release();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
});

test("une lecture retardée d’un compte quitté reste inutilisable pour le journal", async () => {
	const raw = journalFor(historicalCapacity({ accepted: true }));
	const s = await fixture({ capacity: 1285, balance: 294, ledger: raw });
	s.account.capacity = 1290;
	s.account.balance = 244;
	let finish;
	s.account.delayedReads = [new Promise((resolve) => { finish = resolve; })];
	const read = s.nativeRead();
	await flush();
	s.setAccountId(8);
	finish();
	await read;
	await s.node("auto-verify").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_8"), null);
});

test("une recharge estimée par le temps ne confirme pas une recharge achetée", async () => {
	const pending = { type: "Energy", amount: 1, before: 0, balance: 50, cost: 10, accepted: true };
	const s = await fixture({ energy: 0, capacity: 100, balance: 0, ledger: JSON.stringify({ spent: 0, pending }) });
	s.account.date = new Date(1600 * 1000).toUTCString();
	await s.nativeRead();
	await s.node("auto-verify").events.click();
	assert.match(s.node("auto-diagnostic").textContent, /avant 0 \/ attendu 20 \/ observé 0/);
	assert.equal(purchaseLedger(s).spent, 0);
	s.account.energy = 20;
	await s.nativeRead();
	await s.node("auto-verify").events.click();
	assert.equal(purchaseLedger(s).spent, 10);
});

test("un délai serveur historique reste respecté sans nouvel envoi", async () => {
	const retryAt = Date.now() + 60000;
	const history = [{ ...historicalCapacity(), httpStatus: 429, resolution: "refused", resolvedAt: 1 }];
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journalFor(null, { retryAt, history }),
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	assert.match((await diagnose(s)).reason, /délai serveur/);
	s.elapse(61000);
	assert.equal((await diagnose(s)).proposal.cost, 50);
	assert.deepEqual(purchaseLedger(s).history, history);
});

test("une erreur de stockage ne réinitialise pas le journal et le conseil reste bloqué", async () => {
	const raw = journalFor();
	const s = await fixture({ balance: 810, ledger: raw, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.storage.purchaseReadError = true;
	assert.equal(await s.bot.purchaseDebug(), null);
	assert.match(s.node("auto-message").textContent, /illisible/);
	s.storage.purchaseReadError = false;
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
});

test("la migration v1.1.17 conserve les dépenses et permet l’archivage explicite", async () => {
	const pending = historicalCapacity();
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journalFor(pending), settings: { automaticPurchases: automatic(["EnergyCapacity"]), drawingStrategy: "top-down" } });
	await s.node("auto-archive").events.click();
	const ledger = purchaseLedger(s);
	assert.equal(ledger.spent, 15350);
	assert.equal(ledger.pending, null);
	assert.equal(ledger.suspended, true);
	assert.equal(ledger.history[0].resolution, "indeterminate");
	assert.equal(ledger.history[0].observation.balance, 4050);
	assert.equal(ledger.history[0].observation.expectedBalance, 1220);
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	assert.equal(s.bot.settings().drawingStrategy, "top-down");
	const restarted = await fixture({ capacity: 1290, balance: 810, ledger: JSON.stringify(ledger),
		settings: JSON.parse(s.storage.getItem(settingsKey)) });
	assert.equal((await diagnose(restarted)).suspended, true);
	await restarted.node("auto-resume").events.click();
	assert.equal(purchaseLedger(restarted).suspended, false);
	assert.equal(restarted.bot.settings().automaticPurchases.accountId, null);
	assert.equal((await diagnose(restarted)).proposal.before, 1290);
	assert.deepEqual(restarted.purchases, []);
});

test("la migration v1.1.18 préserve l’intégralité des écritures confirmées", async () => {
	const previous = { ...historicalCapacity({ before: 1280, accepted: true, httpStatus: 200 }), resolution: "confirmed", resolvedAt: 123 };
	const pending = historicalCapacity({ httpStatus: 0, accepted: false, startedAt: 456 });
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journalFor(pending, { history: [previous], retryAt: 1 }) });
	await s.node("auto-archive").events.click();
	assert.deepEqual(purchaseLedger(s).history[0], previous);
	assert.equal(purchaseLedger(s).history[1].startedAt, 456);
	assert.equal(purchaseLedger(s).retryAt, 1);
});

test("l’archivage annulé et la réactivation refusée conservent le journal", async () => {
	const raw = journalFor(historicalCapacity());
	const s = await fixture({ capacity: 1290, balance: 810, ledger: raw, allow: false });
	await s.node("auto-archive").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	const archived = journalFor(null, { history: [indeterminateCapacity()], suspended: true });
	const reloaded = await fixture({ capacity: 1290, balance: 810, ledger: archived, allow: false,
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	await reloaded.node("auto-resume").events.click();
	assert.equal(reloaded.storage.getItem(settingsKey + "_purchases_7"), archived);
});

test("une archive de capacité sans effet durable ne conseille pas une répétition", async () => {
	const s = await fixture({ capacity: 1285, balance: 810, ledger: journalFor(null, { history: [indeterminateCapacity()] }),
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	assert.match((await diagnose(s)).reason, /pourrait répéter/);
	assert.match((await s.bot.buyEnergyCapacity()).reason, /pourrait répéter/);
});

test("une recharge et la même couleur archivées restent protégées en assistance", async () => {
	for (const type of ["Energy", "ExtraColor"]) {
		const entry = { type, amount: type === "Energy" ? 1 : 0x123456, before: type === "Energy" ? 0 : null,
			balance: 1470, cost: type === "Energy" ? 10 : 100, resolution: "indeterminate", resolvedAt: 1 };
		const s = await fixture({ energy: 0, capacity: 1290, balance: 810, pixels: 1,
			template: new Uint8Array([0x12, 0x34, 0x56, 255]), ledger: journalFor(null, { history: [entry] }),
			settings: { automaticPurchases: automatic([type]) } });
		assert.match((await diagnose(s)).reason, /pourrait répéter/);
		assert.deepEqual(s.purchases, []);
	}
});

test("une écriture impossible conserve l’achat historique en attente", async () => {
	const raw = journalFor(historicalCapacity());
	const s = await fixture({ capacity: 1290, balance: 810, ledger: raw,
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.storage.purchaseWriteError = true;
	await s.node("auto-archive").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	assert.deepEqual(s.purchases, []);
});

test("les données Christmas ne sont jamais interprétées comme les ressources World", async () => {
	const s = await fixture({ capacity: 1300, balance: 1278, activeEvent: 2,
		eventEnergy: [{ eventId: 2, energy: 12, maxEnergy: 30, energyRate: 5, pixels: 100 }],
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	const view = await diagnose(s);
	assert.equal(view.proposal.before, 1300);
	assert.equal(view.balance, 1278);
	assert.match(view.layer.text, /Christmas.*12 \/ 30/);
	assert.match(s.node("auto-layer").textContent, /boutique World/);
	await s.bot.start();
	assert.deepEqual(s.requests, []);
	assert.match(s.node("message").textContent, /World/);
});

test("un événement sélectionné dont les ressources ne sont pas fournies reste inconnu", async () => {
	const s = await fixture({ activeEvent: 2, capacity: 1300, balance: 1278,
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	assert.match((await diagnose(s)).layer.text, /énergie inconnue/);
	assert.equal((await diagnose(s)).proposal.before, 1300);
});

test("un compte invalide ou un solde non entier ne produit aucune proposition", async () => {
	const s = await fixture({ capacity: 1300, balance: 1278, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.account.responseBody = { id: 7, pixels: "illisible", maxEnergy: 1300, energy: 1, energyRate: 15 };
	await s.nativeRead();
	assert.equal((await diagnose(s)).proposal, null);
	s.account.status = 403;
	await s.nativeRead();
	assert.match((await diagnose(s)).reason, /HTTP 403/);
});

test("un diagnostic avec une palette incompatible ne suppose aucun déblocage", async () => {
	const s = await fixture({ balance: 100, settings: { automaticPurchases: automatic(["ExtraColor"]) },
		formatAccountColors: () => ["invalid-color"] });
	assert.match((await diagnose(s)).reason, /palette non vérifiable/);
});

test("une limitation de la boutique native reste visible et aucun envoi n’est répété", async () => {
	const s = await fixture({ capacity: 1300, balance: 1278, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.account.purchaseResponses.push({ status: 429, headers: { "Retry-After": "30" } });
	await s.nativeBuy("EnergyCapacity", 1);
	assert.match((await diagnose(s)).reason, /HTTP 429/);
	assert.match(s.node("auto-native").textContent, /HTTP 429/);
	assert.equal(s.purchases.length, 1);
	s.elapse(31000);
	assert.equal((await diagnose(s)).proposal.before, 1300);
	assert.equal(s.purchases.length, 1);
});

test("une réponse native perdue invalide la lecture serveur et invite à vérifier le compte", async () => {
	const s = await fixture({ capacity: 1300, balance: 1278, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.account.purchaseResponses.push({ throws: true, change(account) { account.capacity += 5; account.balance -= 50; } });
	await assert.rejects(() => s.nativeBuy("EnergyCapacity", 1), /connection interrupted/);
	const failed = await diagnose(s);
	assert.equal(failed.verified, false);
	assert.match(failed.reason, /Résultat natif inconnu/);
	assert.match(s.node("auto-native").textContent, /Réponse inconnue/);
	await s.nativeRead();
	const observed = await diagnose(s);
	assert.equal(observed.proposal.before, 1305);
	assert.equal(observed.balance, 1228);
	assert.equal(s.purchases.length, 1);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), null);
});

test("le diagnostic est isolé par compte et ne révèle aucun identifiant de session", async () => {
	const s = await fixture({ capacity: 1300, balance: 1278, ledger: journalFor(null, { history: [indeterminateCapacity()] }),
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	assert.equal((await diagnose(s)).spent, 15350);
	s.setAccountId(8);
	s.account.capacity = 50;
	s.account.balance = 200;
	await s.nativeRead();
	const second = await diagnose(s);
	assert.equal(second.spent, 0);
	assert.equal(second.uncertain, 0);
	assert.equal(second.proposal.before, 50);
	assert.match(second.authorization, /autre compte/);
	assert.doesNotMatch(JSON.stringify(second), /local-fixture|tokenUser|subject|userId/);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_8"), null);
});

test("une nouvelle session du même compte exige une lecture serveur avant de confirmer l’historique", async () => {
	const raw = journalFor(historicalCapacity({ accepted: true }));
	const s = await fixture({ capacity: 1290, balance: 244, ledger: raw });
	s.changeSession();
	await s.node("auto-verify").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), raw);
	await s.nativeRead();
	await s.node("auto-verify").events.click();
	assert.equal(purchaseLedger(s).spent, 15400);
	assert.deepEqual(s.purchases, []);
});

test("une écriture d’autorisation provenant d’un ancien onglet est signalée sans rétablir l’envoi", async () => {
	const s = await fixture({ capacity: 1300, balance: 1278, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	const old = JSON.parse(s.storage.getItem(settingsKey));
	old.automaticPurchases.accountId = 7;
	s.storage.setItem(settingsKey, JSON.stringify(old));
	const view = await diagnose(s);
	assert.match(view.authorization, /ancienne autorisation.*rechargez/i);
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	assert.deepEqual(s.purchases, []);
});

test("les raccourcis historiques ne contiennent plus de transport d’achat", async () => {
	const s = await fixture({ balance: 1000, pixels: 1, template: new Uint8Array([0x12, 0x34, 0x56, 255]) });
	await s.bot.buyEnergyCapacity(50);
	await s.bot.buyAllEnergyCapacity();
	await s.bot.buyColor("#123456");
	await s.bot.buyMissingColors();
	assert.deepEqual(s.purchases, []);
	assert.doesNotMatch(source, /fetch\(["']\/MakePurchase["']/);
});

test("une observation partielle sépare les pixels confirmés, incorrects, vides et inconnus", async () => {
	const s = await fixture({ pixels: 4 });
	s.account.readTiles = () => ({
		ServerTimestamp: 20,
		Tiles: { "0_0": { Type: "delta", Pixels: [...[
			[0, 0, 0xFFFFFF], [1, 0, 0], [2, 0, -1], [null, 0, 0], [3, 0, 1.5],
		], ...s.painted.values()] } },
	});
	await s.bot.sync();
	assert.equal(s.node("count").textContent, "1 / 4");
	assert.equal(s.node("wrong-count").textContent, "1");
	assert.equal(s.node("empty-count").textContent, "1");
	assert.equal(s.node("unknown-count").textContent, "1");
	assert.equal(s.node("eta").textContent, "—");
	const run = s.bot.start();
	await flush();
	await s.advance(1200);
	await run;
	assert.deepEqual(s.sent, [[[1, 0], [2, 0]]]);
	assert.ok(s.tileReads.every(([tile]) => tile.timestamp === 0));
	assert.equal(s.node("count").textContent, "3 / 4");
	assert.match(s.node("message").textContent, /non observés/);
	assert.equal(s.notifications.length, 0);
});

test("les compteurs réagissent aux seuls deltas et ignorent une réponse plus ancienne", async () => {
	const s = await fixture({ pixels: 3 });
	let version = 0;
	const edits = [
		{ stamp: 20, pixels: [[0, 0, 0xFFFFFF], [1, 0, 0], [2, 0, -1]] },
		{ stamp: 21, pixels: [[1, 0, 0xFFFFFF]] },
		{ stamp: 19, pixels: [[0, 0, 0]] },
	];
	s.account.readTiles = () => {
		const { stamp, pixels } = edits[version++];
		return { ServerTimestamp: stamp, Tiles: { "0_0": { Type: "delta", Pixels: pixels } } };
	};
	await s.bot.sync();
	await s.bot.sync();
	await s.bot.sync();
	assert.deepEqual(s.tileReads.map(([tile]) => tile.timestamp), [0, 20, 21]);
	assert.equal(s.node("count").textContent, "2 / 3");
	assert.equal(s.node("wrong-count").textContent, "0");
	assert.equal(s.node("empty-count").textContent, "1");
	assert.equal(s.node("unknown-count").textContent, "0");
});

test("les tuiles complètes respectent les limites et l’orientation des coordonnées négatives", async () => {
	const decodedTiles = new Map();
	for (const [x, y, rgba] of [
		[-1, 0, [255, 255, 255, 255]], [0, 0, [0, 0, 0, 255]],
		[-1, -1, [0, 0, 0, 0]], [0, -1, [255, 255, 255, 255]],
	]) {
		const originX = Math.floor(x / 1000) * 1000;
		const originY = Math.floor(y / 1000) * 1000;
		const data = new Uint8Array(1000 * 1000 * 4);
		const offset = ((originY + 999 - y) * 1000 + x - originX) * 4;
		data.set(rgba, offset);
		decodedTiles.set(originX + "_" + originY, data);
	}
	const s = await fixture({ pixels: 4, templateWidth: 2, topLeft: { x: -1, y: 0 }, decodedTiles });
	s.account.readTiles = (tiles) => ({
		ServerTimestamp: 30,
		Tiles: Object.fromEntries(tiles.map(({ x, y }) => [
			x + "_" + y, { Type: "full", ColorWebP: x + "_" + y },
		])),
	});
	await s.bot.sync();
	assert.equal(s.tileReads[0].length, 4);
	assert.equal(s.node("count").textContent, "2 / 4");
	assert.equal(s.node("wrong-count").textContent, "1");
	assert.equal(s.node("empty-count").textContent, "1");
	assert.equal(s.node("unknown-count").textContent, "0");
});

test("la priorité intelligente conserve la taille des régions à travers les frontières des tuiles", async () => {
	const pixels = 1003;
	const template = new Uint8Array(pixels * 4).fill(255);
	for (const x of [998, 999, 1000, 1002]) template.set([0x12, 0x34, 0x56, 255], x * 4);
	template.set([0x56, 0x34, 0x12, 255], 1001 * 4);
	const s = await fixture({ pixels, template, energy: 5, capacity: 5, palette: [0xFFFFFF, 0x123456, 0x563412] });
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.sent, [[[1001, 0], [1002, 0], [998, 0], [999, 0], [1000, 0]]]);
	assert.equal(s.node("count").textContent, "5 / " + new Intl.NumberFormat("fr-FR").format(pixels));
	s.bot.stop();
	await run;
});

test("les pixels incorrects prennent la priorité sur les pixels vides si l’option est active", async () => {
	const s = await fixture({ pixels: 3, energy: 1, capacity: 1, settings: { prioritizeIncorrectColors: true } });
	s.painted.set("2,0", [2, 0, 0]);
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.sent, [[[2, 0]]]);
	s.bot.stop();
	await run;
});

test("un pixel modifié après acceptation est signalé et ne repart pas dans la même session", async () => {
	const s = await fixture({ pixels: 2, energy: 2, capacity: 2, settings: { maxBatchSize: 1 } });
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.sent, [[[0, 0]]]);
	s.painted.delete("0,0");
	s.elapse(30000);
	await s.advance(1200);
	assert.deepEqual(s.sent, [[[0, 0]], [[1, 0]]]);
	s.account.energy = 2;
	await s.advance(1200);
	await run;
	assert.equal(s.sent.length, 2);
	assert.match(s.node("message").textContent, /déjà envoyés ont changé/);
	assert.equal(s.node("count").textContent, "1 / 2");
});

test("un nouveau modèle de même taille remplace le cache pendant un envoi", async () => {
	const s = await fixture({ pixels: 1, energy: 2, capacity: 2, palette: [0xFFFFFF, 0x123456] });
	let release;
	s.account.paintResponses.push({ wait: new Promise((resolve) => { release = resolve; }) });
	const run = s.bot.start();
	await flush();
	s.setTemplate(new Uint8Array([0x12, 0x34, 0x56, 255]));
	release();
	await flush();
	await s.advance(1200);
	await run;
	assert.equal(s.sent.length, 2);
	assert.equal(s.painted.get("0,0")[2], 0x123456);
});

test("une réponse HTTP réussie sans confirmation GeoPixels laisse le groupe non observé", async () => {
	const s = await fixture({ pixels: 1 });
	s.account.paintResponses.push({ status: 200, text: "Incomplete" });
	await s.bot.start();
	sizes(s, 1);
	assert.equal(s.node("count").textContent, "0 / 1");
	assert.equal(s.node("unknown-count").textContent, "1");
	assert.match(s.node("message").textContent, /résultat de l’envoi incertain/i);
	assert.equal(s.notifications.length, 0);
});

test("l’estimation utilise le débit observé et affiche les durées longues en jours et heures", async () => {
	const s = await fixture({ pixels: 4, energy: 4, capacity: 4, settings: { maxBatchSize: 1 } });
	const run = s.bot.start();
	await flush();
	assert.equal(s.node("eta").textContent, "—");
	s.elapse(3 * 86400 * 1000);
	await s.advance(1200);
	assert.match(s.node("eta").textContent, /^3 j 0 h$/);
	assert.match(s.node("rate").textContent, /px\/min$/);
	s.bot.stop();
	await run;
});

test("les ressources provisoires n’apparaissent pas avant une lecture réelle de l’énergie", async () => {
	const s = await fixture({ pixels: 1, energy: 30, capacity: 30, initialAccountStatus: 503 });
	assert.equal(s.node("energy").textContent, "Chargement…");
	s.account.status = 200;
	s.account.energy = 22;
	s.account.capacity = 45;
	await s.bot.sync();
	assert.equal(s.node("energy").textContent, "22 / 45");
});

test("les réglages de surveillance sont normalisés et conservés après rechargement", async () => {
	const s = await fixture();
	assert.equal(s.node("work-mode").value, "construction");
	assert.equal(s.node("maintenance-interval").value, 30);
	s.node("work-mode").value = "maintenance";
	s.node("work-mode").events.change();
	s.node("maintenance-interval").value = 3;
	s.node("maintenance-interval").events.change();
	assert.equal(s.node("maintenance-interval").value, 10);
	s.node("maintenance-auto").checked = true;
	s.node("maintenance-auto").events.change();
	const reloaded = await fixture({ settings: JSON.parse(s.storage.getItem(settingsKey)) });
	assert.equal(reloaded.node("work-mode").value, "maintenance");
	assert.equal(reloaded.node("maintenance-interval").value, 10);
	assert.equal(reloaded.node("maintenance-auto").checked, true);
});

test("la maintenance suit les deltas et signale chaque pixel modifié une fois, sans achat ni placement", async () => {
	const s = await fixture({
		pixels: 2, template: new Uint8Array([255, 255, 255, 255, 0x12, 0x34, 0x56, 255]),
		settings: { workMode: "maintenance", maintenanceInterval: 12, automaticPurchases: automatic(["EnergyCapacity", "ExtraColor"]) },
	});
	let version = 0;
	const edits = [
		[[0, 0, 0xFFFFFF], [1, 0, 0x123456]],
		[[0, 0, 0], [0, 0, 0x123456], [1, 0, -1]],
		[],
	];
	s.account.readTiles = () => ({
		ServerTimestamp: 20 + version, Tiles: { "0_0": { Type: "delta", Pixels: edits[version++] } },
	});
	const run = s.bot.start();
	await flush();
	assert.equal(s.node("maintenance-status").textContent, "Active");
	assert.equal(s.node("maintenance-changed").textContent, "0");
	assert.equal(s.node("count").textContent, "2 / 2");
	assert.equal(s.node("work-mode").disabled, true);
	const firstCheck = s.node("maintenance-time").dateTime;
	await s.advance(12000);
	assert.equal(s.node("maintenance-changed").textContent, "2");
	assert.match(s.node("maintenance-samples").textContent, /0, 0 · #FFFFFF → #123456/);
	assert.match(s.node("maintenance-samples").textContent, /1, 0 · #123456 → vide/);
	assert.ok(s.node("maintenance-time").dateTime > firstCheck);
	await s.advance(12000);
	assert.equal(s.node("maintenance-changed").textContent, "0");
	assert.equal(s.node("maintenance-samples").textContent, "");
	assert.deepEqual(s.tileReads.map(([tile]) => tile.timestamp), [0, 20, 21]);
	assert.deepEqual(s.purchases, []);
	sizes(s);
	s.bot.stop();
	await run;
	assert.equal(s.node("maintenance-status").textContent, "Arrêtée");
	assert.equal(s.node("work-mode").disabled, false);
});

test("un refus temporaire de la carte conserve la dernière vérification et respecte Retry-After", async () => {
	const s = await fixture({ pixels: 1, settings: { workMode: "maintenance", maintenanceInterval: 10 } });
	const run = s.bot.start();
	await flush();
	const previous = s.node("maintenance-time").dateTime;
	s.account.tileStatus = 429;
	s.account.tileRetryAfter = "22";
	await s.advance(10000);
	assert.equal(s.node("maintenance-status").textContent, "Vérification interrompue");
	assert.equal(s.node("maintenance-time").dateTime, previous);
	delete s.account.tileStatus;
	await s.advance(22000);
	assert.equal(s.node("maintenance-status").textContent, "Active");
	assert.ok(s.node("maintenance-time").dateTime > previous);
	s.bot.stop();
	await run;
});

test("la construction terminée bascule automatiquement en maintenance et conserve le mode", async () => {
	const s = await fixture({ pixels: 1, settings: { autoMaintenance: true } });
	const run = s.bot.start();
	await flush();
	sizes(s, 1);
	assert.equal(s.node("maintenance-status").textContent, "Active");
	assert.equal(s.node("work-mode").value, "maintenance");
	assert.equal(JSON.parse(s.storage.getItem(settingsKey)).workMode, "maintenance");
	s.painted.delete("0,0");
	await s.advance(30000);
	assert.equal(s.node("maintenance-changed").textContent, "1");
	sizes(s, 1);
	s.bot.stop();
	await run;
});

test("un modèle incomplet en raison d’une couleur non acquise ne déclenche pas le basculement", async () => {
	const s = await fixture({
		pixels: 2, template: new Uint8Array([255, 255, 255, 255, 0x12, 0x34, 0x56, 255]),
		settings: { autoMaintenance: true },
	});
	await s.bot.start();
	sizes(s, 1);
	assert.equal(s.node("work-mode").value, "construction");
	assert.equal(s.node("maintenance-status").textContent, "Inactive");
	assert.match(s.node("message").textContent, /surveillance automatique reportée/i);
});

async function openPalette(session) {
	const section = session.node("palette-section");
	section.open = true;
	section.events.toggle();
	await flush();
}

function choosePaletteColor(session, id, action) {
	const button = { dataset: { color: String(id), colorAction: action } };
	session.node("palette-list").events.click({ target: { closest: () => button } });
}

test("la palette affiche les couleurs effectivement détenues, celles de base et les couleurs manquantes", async () => {
	const s = await fixture({
		pixels: 4, palette: [0x00FF01, 0x123456],
		base: '// let Colors = ["#123456"];\nlet Colors = ["#00FF01", "#00000000"];',
		template: new Uint8Array([0, 255, 1, 255, 0, 255, 1, 255, 0x12, 0x34, 0x56, 255, 0x65, 0x43, 0x21, 255]),
	});
	await openPalette(s);
	const list = s.node("palette-list").innerHTML;
	assert.match(list, /#00FF01<\/strong> <small>Gratuite · palette de base/);
	assert.match(list, /#123456<\/strong> <small>Débloquée/);
	assert.match(list, /#654321<\/strong> <small>Manquante/);
	assert.match(list, /2 px · 2 retenus/);
	assert.equal(s.node("count").textContent, "0 / 3");
	assert.equal(s.tileReads.length, 0);
});

test("la sélection visuelle d’une priorité conserve les autres couleurs et modifie l’ordre d’envoi", async () => {
	const s = await fixture({
		pixels: 2, palette: [0xFFFFFF, 0x123456],
		template: new Uint8Array([255, 255, 255, 255, 0x12, 0x34, 0x56, 255]),
	});
	await openPalette(s);
	choosePaletteColor(s, 0x123456, "priorityColors");
	await flush();
	assert.equal(s.node("count").textContent, "0 / 2");
	assert.match(s.node("palette-list").innerHTML, /aria-label="Priorité #123456" aria-pressed="true"/);
	await s.bot.start();
	assert.deepEqual(s.sent, [[[1, 0], [0, 0]]]);

	s.node("priority-only").checked = true;
	s.node("priority-only").events.change();
	await flush();
	assert.equal(s.node("count").textContent, "1 / 1");
	choosePaletteColor(s, 0x123456, "ignoredColors");
	await flush();
	assert.equal(s.node("count").textContent, "0 / 0");
	assert.match(s.node("palette-list").innerHTML, /aria-label="Exclure #123456" aria-pressed="true"/);
	const stored = JSON.parse(s.storage.getItem(settingsKey));
	assert.equal(stored.onlyPriorityColors, true);
	assert.deepEqual(stored.priorityColors, [0x123456]);
	assert.deepEqual(stored.ignoredColors, [0x123456]);
});

test("une liste prioritaire héritée garde son ancien filtrage jusqu’à désactivation explicite", async () => {
	const s = await fixture({
		pixels: 2, palette: [0xFFFFFF, 0x123456], settings: { priorityColors: ["#123456"] },
		template: new Uint8Array([255, 255, 255, 255, 0x12, 0x34, 0x56, 255]),
	});
	await openPalette(s);
	assert.equal(s.node("priority-only").checked, true);
	assert.equal(s.node("count").textContent, "0 / 1");
	s.node("priority-only").checked = false;
	s.node("priority-only").events.change();
	await flush();
	assert.equal(s.node("count").textContent, "0 / 2");
});

test("le filtre de la palette de base ne désactive pas l’effacement", async () => {
	const s = await fixture({
		pixels: 2, settings: { includeFreeColors: false, includeTransparent: true },
		template: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0]),
	});
	await openPalette(s);
	assert.match(s.node("palette-list").innerHTML, /#00000000<\/strong> <small>Effacement/);
	assert.equal(s.node("count").textContent, "0 / 1");
	s.painted.set("1,0", [1, 0, 0xFFFFFF]);
	await s.bot.start();
	assert.deepEqual(s.sent, [[[1, 0]]]);
	assert.equal(s.painted.get("1,0")[2], -1);
});

test("une palette de base illisible et un compte indisponible ne sont pas remplacés par des suppositions", async () => {
	const unknown = await fixture({ pixels: 1, initialAccountStatus: 503 });
	await openPalette(unknown);
	assert.match(unknown.node("palette-list").innerHTML, /Disponibilité inconnue/);
	await unknown.bot.start();
	sizes(unknown);
	assert.match(unknown.node("message").textContent, /palette du compte.*indisponible/);

	const base = await fixture({ pixels: 1, base: "let Colors = getPalette();", settings: { includeFreeColors: false } });
	await openPalette(base);
	assert.match(base.node("palette-list").innerHTML, /Disponible · type inconnu/);
	await base.bot.start();
	sizes(base);
	assert.match(base.node("message").textContent, /palette de base est indisponible/);
});

test("un conseil du userscript et un achat natif actualisent la palette et les compteurs", async () => {
	const s = await fixture({ pixels: 3, template: new Uint8Array([0x12, 0x34, 0x56, 255, 0x65, 0x43, 0x21, 255, 0xAB, 0xCD, 0xEF, 255]) });
	await openPalette(s);
	assert.equal(s.node("count").textContent, "0 / 0");
	await s.bot.buyColor("#123456");
	assert.deepEqual(s.purchases, []);
	await s.nativeBuy("ExtraColor", 0x123456);
	await s.triggerPagePurchase();
	assert.match(s.node("palette-list").innerHTML, /#123456<\/strong> <small>Débloquée/);
	assert.equal(s.node("count").textContent, "0 / 1");
	s.account.purchaseResponses.push({ noEffect: true });
	await s.nativeBuy("ExtraColor", 0x654321);
	await s.triggerPagePurchase();
	assert.match(s.node("palette-list").innerHTML, /#654321<\/strong> <small>Manquante/);
	s.account.colors.push(0xABCDEF);
	await s.triggerPagePurchase();
	assert.match(s.node("palette-list").innerHTML, /#ABCDEF<\/strong> <small>Débloquée/);
	assert.equal(s.node("count").textContent, "0 / 2");
});

test("un changement de compte remplace les couleurs vérifiées du compte précédent", async () => {
	const s = await fixture({
		pixels: 1, palette: [0x123456], template: new Uint8Array([0x12, 0x34, 0x56, 255]),
	});
	await openPalette(s);
	assert.match(s.node("palette-list").innerHTML, /Débloquée/);
	s.setAccountId(8);
	s.account.colors = [];
	await s.triggerPagePurchase();
	assert.match(s.node("palette-list").innerHTML, /Manquante/);
	assert.equal(s.node("count").textContent, "0 / 0");
});

test("une réponse tardive ne remplace pas une palette plus récente du même compte", async () => {
	const s = await fixture({ pixels: 1, template: new Uint8Array([0x12, 0x34, 0x56, 255]) });
	await openPalette(s);
	let release;
	s.account.delayedReads = [new Promise((resolve) => { release = resolve; })];
	await s.triggerPagePurchase();
	s.account.colors.push(0x123456);
	await s.triggerPagePurchase();
	assert.match(s.node("palette-list").innerHTML, /Débloquée/);
	release();
	await flush();
	assert.match(s.node("palette-list").innerHTML, /Débloquée/);
	assert.equal(s.node("count").textContent, "0 / 1");
});

test("la palette limite les éléments affichés et retrouve un code HEX indépendamment de la page", async () => {
	const pixels = 21;
	const template = new Uint8Array(pixels * 4);
	for (let index = 0; index < pixels; index++) template.set([0x12, 0x34, index, 255], index * 4);
	const s = await fixture({ pixels, template });
	await openPalette(s);
	assert.equal(s.node("palette-page").textContent, "1 / 2");
	assert.equal((s.node("palette-list").innerHTML.match(/class="gpc-palette-row"/g) ?? []).length, 20);
	s.node("palette-next").events.click();
	assert.equal(s.node("palette-page").textContent, "2 / 2");
	assert.match(s.node("palette-list").innerHTML, /#123414/);
	s.node("palette-search").value = "#123401";
	s.node("palette-search").events.input();
	assert.equal(s.node("palette-page").textContent, "1 / 1");
	assert.match(s.node("palette-list").innerHTML, /#123401/);
	assert.doesNotMatch(s.node("palette-list").innerHTML, /#123414/);
});

test("le format CSV réel restaure les statistiques des 35 couleurs du modèle, y compris après rechargement", async () => {
	const palette = Array.from({ length: 35 }, (_, index) => 0x123400 + index);
	const template = new Uint8Array(palette.flatMap((color) => [color >>> 16, (color >>> 8) & 255, color & 255, 255]));
	const config = { pixels: 35, palette, template, formatAccountColors: (colors) => colors.join(", ") };
	for (let reload = 0; reload < 2; reload++) {
		const s = await fixture(config);
		await openPalette(s);
		assert.equal(s.node("energy").textContent, "10 / 10");
		assert.equal(s.node("count").textContent, "0 / 35");
		assert.equal(s.node("palette-status").textContent, "Palette du compte synchronisée");
		assert.equal(s.bot.paletteDebug().format, "liste texte");
		assert.equal(s.bot.paletteDebug().ownedCount, 35);
	}
});

test("les identifiants texte et HEX sont normalisés, et la transparence reste hors des couleurs détenues", async () => {
	const s = await fixture({
		pixels: 3, template: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 0x12, 0x34, 0x56, 255]),
		formatAccountColors: () => ["16777215", "#123456", "0x123456", 0, "-1", "#00000000"],
	});
	await openPalette(s);
	s.node("palette-source").value = "account";
	s.node("palette-source").events.change();
	assert.equal(s.bot.paletteDebug().ownedCount, 3);
	assert.match(s.node("palette-list").innerHTML, /#FFFFFF/);
	assert.match(s.node("palette-list").innerHTML, /#123456/);
	assert.match(s.node("palette-list").innerHTML, /#000000/);
	assert.doesNotMatch(s.node("palette-list").innerHTML, /#00000000/);
	assert.equal(s.node("palette-transparency").hidden, false);
	assert.equal(s.node("count").textContent, "0 / 3");
});

test("un échec réel est diagnostiqué et Actualiser retrouve ensuite la palette", async () => {
	const s = await fixture({ pixels: 1, initialAccountStatus: 503 });
	await openPalette(s);
	assert.equal(s.node("palette-status").textContent, "Erreur de lecture de la palette du compte");
	assert.match(s.node("palette-diagnostic").textContent, /HTTP 503/);
	s.account.status = 200;
	let release;
	s.account.delayedReads = [new Promise((resolve) => { release = resolve; })];
	const button = s.node("palette-refresh");
	const refreshing = button.events.click();
	await flush();
	assert.equal(button.disabled, true);
	assert.match(s.node("palette-status").textContent, /chargement/);
	release();
	await refreshing;
	assert.equal(button.disabled, false);
	assert.equal(s.bot.paletteDebug().status, "synced");
	assert.equal(s.node("count").textContent, "0 / 1");
});

test("une valeur illisible ne crée ni palette partielle ni fuite de données", async () => {
	const s = await fixture({
		pixels: 1, nativeColors: null,
		formatAccountColors: () => ["#FFFFFF", "texte-prive-a-ne-pas-afficher"],
	});
	await openPalette(s);
	assert.equal(s.node("energy").textContent, "10 / 10");
	assert.equal(s.bot.paletteDebug().status, "error");
	assert.equal(s.bot.paletteDebug().ownedCount, null);
	assert.match(s.node("palette-list").innerHTML, /Disponibilité inconnue/);
	assert.doesNotMatch(JSON.stringify(s.bot.paletteDebug()) + s.node("palette-diagnostic").textContent,
		/local-fixture|texte-prive-a-ne-pas-afficher|userId|token/i);
});

test("la palette native devient utilisable après rattachement à la session active", async () => {
	const s = await fixture({
		pixels: 1, nativeColors: ["#FFFFFF", "#00000000"], formatAccountColors: () => undefined,
		template: new Uint8Array([0x12, 0x34, 0x56, 255]),
	});
	await openPalette(s);
	assert.equal(s.bot.paletteDebug().status, "unavailable");
	assert.match(s.bot.paletteDebug().native, /rattachement non vérifié/);
	assert.equal(s.node("count").textContent, "0 / 0");
	s.setNativeColors(["#FFFFFF", "#123456", "#00000000"]);
	await s.node("palette-refresh").events.click();
	assert.equal(s.bot.paletteDebug().source, "Colors (palette native)");
	assert.equal(s.bot.paletteDebug().ownedCount, 2);
	assert.equal(s.node("count").textContent, "0 / 1");
	s.setAccountId(8);
	await s.node("palette-refresh").events.click();
	assert.equal(s.bot.paletteDebug().status, "unavailable");
	assert.equal(s.bot.paletteDebug().ownedCount, null);
	assert.match(s.node("palette-list").innerHTML, /Disponibilité inconnue/);
	assert.equal(s.node("count").textContent, "0 / 0");
});

test("le profil de page vérifié reste utilisable si la réponse d’énergie omet la palette", async () => {
	const s = await fixture({
		pixels: 1, nativeProfile: { id: 7, colors: "#123456" }, formatAccountColors: () => undefined,
		template: new Uint8Array([0x12, 0x34, 0x56, 255]),
	});
	await openPalette(s);
	assert.equal(s.bot.paletteDebug().source, "Profil de la page");
	assert.equal(s.node("count").textContent, "0 / 1");
});

test("une déconnexion rend la palette indisponible même si la page conserve l’ancien profil", async () => {
	const s = await fixture({ pixels: 1 });
	await openPalette(s);
	assert.equal(s.bot.paletteDebug().ownedCount, 1);
	s.logout();
	await s.node("palette-refresh").events.click();
	assert.equal(s.bot.paletteDebug().status, "unavailable");
	assert.equal(s.bot.paletteDebug().ownedCount, null);
	assert.match(s.node("palette-list").innerHTML, /Disponibilité inconnue/);
});

test("le tarif du conseil utilise une palette CSV normalisée et la gratuité native", async () => {
	const s = await fixture({ pixels: 1, balance: 0, template: new Uint8Array([0x12, 0x34, 0x56, 255]),
		formatAccountColors: (colors) => colors.join(", "), settings: { automaticPurchases: automatic(["ExtraColor"]) } });
	const result = await diagnose(s);
	assert.equal(result.proposal.amount, 0x123456);
	assert.equal(result.proposal.cost, 0);
	assert.deepEqual(s.purchases, []);
});

async function gridFixture(width, height, options = {}) {
	const pixels = width * height;
	const s = await fixture({ pixels, templateWidth: width, energy: pixels, capacity: pixels, ...options });
	s.account.readTiles = (tiles) => ({
		ServerTimestamp: 1,
		Tiles: Object.fromEntries(tiles.map(({ x: tileX, y: tileY }) => {
			const pixelsInTile = [];
			for (let y = Math.min(0, tileY + 999); y >= Math.max(1 - height, tileY); y--) {
				for (let x = Math.max(0, tileX); x < Math.min(width, tileX + 1000); x++) {
					pixelsInTile.push(s.painted.get(x + "," + y) ?? [x, y, -1]);
				}
			}
			return [tileX + "_" + tileY, { Type: "delta", Pixels: pixelsInTile }];
		})),
	});
	return s;
}

for (const [strategy, coordinates] of [
	["top-down", [[0, 0], [1, 0], [2, 0], [0, -1], [1, -1], [2, -1]]],
	["bottom-up", [[0, -1], [1, -1], [2, -1], [0, 0], [1, 0], [2, 0]]],
	["left-right", [[0, 0], [0, -1], [1, 0], [1, -1], [2, 0], [2, -1]]],
	["right-left", [[2, 0], [2, -1], [1, 0], [1, -1], [0, 0], [0, -1]]],
]) {
	test("l’ordre directionnel " + strategy + " est appliqué aux envois", async () => {
		const s = await gridFixture(3, 2, { settings: { drawingStrategy: strategy } });
		await s.bot.start();
		assert.deepEqual(s.sent, [coordinates]);
	});
}

test("les stratégies radiales utilisent le centre de la sélection", async () => {
	const areas = [{ mode: "include", x1: 2, y1: 0, x2: 4, y2: -2 }];
	for (const [drawingStrategy, first, last] of [
		["center-out", [3, -1], [4, -2]], ["outside-in", [2, 0], [3, -1]],
	]) {
		const s = await gridFixture(5, 3, { settings: { drawingStrategy, areas } });
		await s.bot.start();
		assert.equal(s.sent[0].length, 9);
		assert.deepEqual(s.sent[0][0], first);
		assert.deepEqual(s.sent[0].at(-1), last);
	}
});

test("les grandes distances radiales conservent leur ordre au-delà de 32 bits", async () => {
	const width = 70001;
	const s = await gridFixture(width, 1, {
		energy: 4, capacity: 4, settings: { drawingStrategy: "outside-in" },
	});
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.sent, [[[0, 0], [70000, 0], [1, 0], [69999, 0]]]);
	s.bot.stop();
	await run;
});

test("les contours incluent les frontières de couleurs et laissent les intérieurs en dernier", async () => {
	const template = new Uint8Array(25 * 4).fill(255);
	template.set([0x12, 0x34, 0x56, 255], 12 * 4);
	const s = await gridFixture(5, 5, {
		template, palette: [0xFFFFFF, 0x123456], settings: { drawingStrategy: "contours" },
	});
	await s.bot.start();
	assert.deepEqual(s.sent[0].slice(-4), [[1, -1], [3, -1], [1, -3], [3, -3]]);
	assert.ok(s.sent[0].slice(0, -4).some(([x, y]) => x === 2 && y === -1));
});

test("le mode par couleur regroupe réellement les pixels, même à fréquence égale", async () => {
	const template = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
	const s = await gridFixture(4, 1, { template, palette: [0xFFFFFF, 0], settings: { drawingStrategy: "color" } });
	await s.bot.start();
	assert.deepEqual(s.sent, [[[1, 0], [3, 0], [0, 0], [2, 0]]]);
});

test("la stratégie respecte les priorités, les exclusions, les zones et la taille des salves", async () => {
	const template = new Uint8Array([
		0x12, 0x34, 0x56, 255, 0x12, 0x34, 0x56, 255, 255, 255, 255, 255,
		255, 255, 255, 255, 0, 0, 0, 255, 0x12, 0x34, 0x56, 255,
	]);
	const s = await gridFixture(3, 2, {
		template, palette: [0xFFFFFF, 0x123456, 0], energy: 3, capacity: 3,
		settings: {
			drawingStrategy: "left-right", maxBatchSize: 2, energyReserve: 1,
			priorityColors: [0x123456], onlyPriorityColors: false, ignoredColors: [0],
			areas: [{ mode: "include", x1: 1, y1: 0, x2: 2, y2: -1 }],
		},
	});
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.sent, [[[1, 0], [2, -1]]]);
	assert.equal(s.node("count").textContent, "2 / 3");
	assert.equal(s.account.energy, 1);
	s.bot.stop();
	await run;
});

test("l’ancienne option de priorité intelligente est migrée et la stratégie aléatoire persiste", async () => {
	const smart = await fixture({ settings: { smartPriority: true } });
	assert.equal(smart.bot.settings().drawingStrategy, "smart");
	const older = await gridFixture(4, 3, { settings: { smartPriority: false } });
	assert.equal(older.bot.settings().drawingStrategy, "color");
	const selector = older.node("drawing-strategy");
	selector.value = "random";
	selector.events.change();
	const saved = JSON.parse(older.storage.getItem(settingsKey));
	assert.equal(saved.drawingStrategy, "random");
	assert.ok(Number.isInteger(saved.drawingSeed));
	const reloaded = await gridFixture(4, 3, { settings: saved });
	await older.bot.start();
	await reloaded.bot.start();
	assert.deepEqual(reloaded.sent, older.sent);
	assert.equal(new Set(older.sent[0].map(([x, y]) => x + "," + y)).size, 12);
	assert.notDeepEqual(older.sent[0], Array.from({ length: 12 }, (_, index) => [index % 4, -Math.floor(index / 4)]));
});

test("l’aperçu numéroté est rendu à l’ouverture puis seulement si la stratégie change", async () => {
	const s = await fixture({ settings: { drawingStrategy: "top-down" } });
	const section = s.node("drawing-section");
	const preview = s.node("drawing-preview");
	let markup = "";
	let writes = 0;
	Object.defineProperty(preview, "innerHTML", { get: () => markup, set(value) { markup = value; writes++; } });
	assert.equal(writes, 0);
	section.open = true;
	section.events.toggle();
	await flush();
	assert.equal(writes, 1);
	assert.deepEqual([...markup.matchAll(/>(\d+)<\/span>/g)].map((match) => Number(match[1])),
		Array.from({ length: 25 }, (_, rank) => rank + 1));
	section.open = false;
	section.events.toggle();
	section.open = true;
	section.events.toggle();
	await flush();
	assert.equal(writes, 1);
	const selector = s.node("drawing-strategy");
	selector.value = "center-out";
	selector.events.change();
	await flush();
	assert.equal(writes, 2);
	assert.equal([...markup.matchAll(/>(\d+)<\/span>/g)][12][1], "1");
	assert.match(s.node("drawing-description").textContent, /centre/);
});

test("changer la stratégie pendant la maintenance conserve la référence du delta", async () => {
	const s = await fixture({ pixels: 1, settings: { workMode: "maintenance", maintenanceInterval: 10 } });
	const run = s.bot.start();
	await flush();
	const selector = s.node("drawing-strategy");
	selector.value = "outside-in";
	selector.events.change();
	s.painted.set("0,0", [0, 0, 0xFFFFFF]);
	await s.advance(10000);
	assert.equal(s.node("maintenance-changed").textContent, "1");
	assert.equal(s.tileReads[1][0].timestamp, 1);
	sizes(s);
	s.bot.stop();
	await run;
});
