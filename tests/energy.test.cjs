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
} = {}) {
	const nodes = new Map();
	const timers = new Map();
	const requests = [];
	const sent = [];
	const tileReads = [];
	const purchases = [];
	const confirmations = [];
	const notifications = [];
	const painted = new Map();
	const windowEvents = new Map();
	const activeLocks = new Set();
	const account = { energy, capacity, balance, colors: [...palette], paintResponses: [], purchaseResponses: [], status: initialAccountStatus, date: null, tick: 1, rate };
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
		};
	}

	async function fetch(url, init) {
		if (url === "https://geopixels.net/js/index.js?c=4") return reply(200, base);
		const body = JSON.parse(init.body);
		if (url === "/GetUserData") {
			const response = reply(account.status, account.responseBody ?? {
				energy: account.reportedEnergy ?? account.energy, maxEnergy: account.capacity, checkedTick: account.tick,
				energyRate: account.rate, pixels: account.balance * 5, colors: account.formatColors(account.colors), id: account.id ?? 7,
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
		Colors: nativeColors, userData: nativeProfile,
		ghostImageOriginalData: { width: templateWidth, data: template ?? new Uint8Array(pixels * 4).fill(255) },
		ghostImageTopLeft: topLeft,
	});
	context.window = context;
	context.document = {
		readyState: "complete", createElement,
		scripts: [{ src: "https://geopixels.net/js/index.js?c=4" }],
		getElementById(id) {
			if (id === "freeColorNotice") return {};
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
		async triggerPagePurchase() {
			context.dispatchEvent({ type: "gpc-account-purchase" });
			await flush();
		},
		setAccountId(id) { context.userID = id; account.id = id; },
		holdPurchaseLock() {
			const key = settingsKey + "_purchases_7";
			activeLocks.add(key);
			return () => activeLocks.delete(key);
		},
		setNativeColors(colors) { context.Colors = colors; },
		logout() { context.tokenUser = ""; },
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
	assert.equal(s.bot.version, "1.1.19");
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

test("les achats exigent une autorisation explicite et toute modification la retire", async () => {
	const s = await fixture({ pixels: 1, balance: 100, settings: {
		automaticPurchases: automatic(["EnergyCapacity"], { accountId: null }),
	} });
	assert.equal(s.confirmations.length, 0);
	await s.bot.start();
	assert.deepEqual(s.purchases, []);
	s.node("auto-authorize").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(s.bot.settings().automaticPurchases.accountId, 7);
	s.node("auto-higher-EnergyCapacity").events.click();
	assert.equal(s.bot.settings().automaticPurchases.order[0], "EnergyCapacity");
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	const denied = await fixture({ allow: false, settings: {
		automaticPurchases: automatic(["Energy"], { accountId: null }),
	} });
	denied.node("auto-authorize").events.click();
	assert.equal(denied.bot.settings().automaticPurchases.accountId, null);
});

test("le mode illimité dépense selon la priorité et réévalue pendant l’attente d’une salve", async () => {
	const s = await fixture({ energy: 0, capacity: 50, rate: 17, balance: 1060, settings: {
		automaticPurchases: automatic(["FasterRecharge", "EnergyCapacity", "Energy"], { reserve: 10 }),
	} });
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, [{ type: "FasterRecharge", amount: 1 }]);
	await s.advance(1200);
	await s.advance(1200);
	assert.deepEqual(s.purchases.map(({ type }) => type), ["FasterRecharge", "FasterRecharge", "EnergyCapacity"]);
	assert.equal(s.account.rate, 15);
	assert.equal(s.account.capacity, 55);
	assert.equal(s.account.balance, 10);
	assert.equal(purchaseLedger(s).spent, 1050);
	await s.advance(1200);
	assert.match(s.node("auto-message").textContent, /solde insuffisant/i);
	assert.match(s.node("auto-next").textContent, /Capacité énergétique/);
	assert.equal(s.node("energy").textContent, "0 / 55");
	sizes(s);
	s.bot.stop();
	await run;
});

test("le plafond limité et la réserve utilisent le tarif affiché et les dépenses cumulées", async () => {
	const config = automatic(["EnergyCapacity"], { policy: "limited", limit: 120, reserve: 20 });
	const s = await fixture({ energy: 0, balance: 150, settings: { automaticPurchases: config } });
	s.tariffs.EnergyCapacity = 60;
	const run = s.bot.start();
	await flush();
	await s.advance(1200);
	await s.advance(1200);
	assert.equal(s.purchases.length, 2);
	assert.equal(s.account.balance, 30);
	assert.equal(s.node("auto-spent").textContent, "120 Pixels");
	s.account.balance = 100;
	await s.advance(15000);
	assert.equal(s.purchases.length, 2);
	assert.match(s.node("auto-message").textContent, /plafond cumulé/i);
	const journal = s.storage.getItem(settingsKey + "_purchases_7");
	s.bot.stop();
	await run;

	const reloaded = await fixture({ energy: 0, balance: 100, ledger: journal, settings: { automaticPurchases: config } });
	const resumed = reloaded.bot.start();
	await flush();
	assert.deepEqual(reloaded.purchases, []);
	assert.equal(reloaded.node("auto-spent").textContent, "120 Pixels");
	reloaded.bot.stop();
	await resumed;
});

test("la recharge confirmée ajoute 20 points avant que la salve puisse peindre", async () => {
	const s = await fixture({ energy: 0, capacity: 15, balance: 10, pixels: 1, bridge: false, settings: {
		automaticPurchases: automatic(["Energy"]),
	} });
	await s.bot.start();
	assert.deepEqual(s.purchases, [{ type: "Energy", amount: 1 }]);
	assert.equal(s.account.energy, 19);
	assert.equal(s.account.balance, 0);
	assert.equal(purchaseLedger(s).spent, 10);
	sizes(s, 1);
});

test("les couleurs sont vérifiées sur la carte et les déblocages gratuits restent possibles sans Pixels", async () => {
	const s = await fixture({
		pixels: 4, balance: 0,
		template: new Uint8Array([255, 255, 255, 255, 0x12, 0x34, 0x56, 255, 0x65, 0x43, 0x21, 255, 0x32, 0x54, 0x76, 255]),
		settings: { ignoredColors: ["#325476"], automaticPurchases: automatic(["ExtraColor"]) },
	});
	s.painted.set("1,0", [1, 0, 0x123456]);
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, [{ type: "ExtraColor", amount: 0x654321 }]);
	assert.equal(purchaseLedger(s).spent, 0);
	await s.advance(1200);
	sizes(s, 2);
	await s.advance(1200);
	await run;
	assert.equal(s.purchases.length, 1);
	assert.equal(s.painted.get("2,0")[2], 0x654321);
	assert.equal(s.painted.has("3,0"), false);
});

test("une couleur payante respecte la réserve et utilise le tarif affiché", async () => {
	const fullPalette = [0xFFFFFF, ...Array.from({ length: 33 }, (_, index) => index)];
	const s = await fixture({
		pixels: 1, energy: 0, balance: 100, palette: fullPalette,
		template: new Uint8Array([0x12, 0x34, 0x56, 255]),
		settings: { automaticPurchases: automatic(["ExtraColor"], { reserve: 5 }) },
	});
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	assert.match(s.node("auto-next").textContent, /100 Pixels/);
	s.account.balance = 105;
	await s.advance(15000);
	assert.deepEqual(s.purchases, [{ type: "ExtraColor", amount: 0x123456 }]);
	assert.equal(s.account.balance, 5);
	assert.equal(purchaseLedger(s).spent, 100);
	s.bot.stop();
	await run;
});

test("une réponse supposée favorable sans effet vérifié bloque toute répétition après rechargement", async () => {
	const config = automatic(["EnergyCapacity"], { policy: "limited", limit: 50 });
	const s = await fixture({ energy: 0, balance: 100, settings: { automaticPurchases: config } });
	s.account.purchaseResponses.push({ noEffect: true });
	const run = s.bot.start();
	await flush();
	assert.equal(s.purchases.length, 1);
	assert.equal(purchaseLedger(s).spent, 0);
	assert.match(s.node("auto-message").textContent, /résultat non confirmé/i);
	const journal = s.storage.getItem(settingsKey + "_purchases_7");
	assert.equal(purchaseLedger(s).pending.type, "EnergyCapacity");
	s.bot.stop();
	await run;

	const reloaded = await fixture({ energy: 0, balance: 100, ledger: journal, settings: { automaticPurchases: config } });
	const resumed = reloaded.bot.start();
	await flush();
	assert.deepEqual(reloaded.purchases, []);
	assert.match(reloaded.node("auto-message").textContent, /achat précédent non confirmé/i);
	reloaded.account.capacity = 15;
	reloaded.account.balance = 50;
	await reloaded.advance(15000);
	assert.equal(purchaseLedger(reloaded).spent, 50);
	assert.equal(purchaseLedger(reloaded).pending, null);
	assert.deepEqual(reloaded.purchases, []);
	reloaded.bot.stop();
	await resumed;
});

test("un délai réseau ambigu n’essaie jamais un autre chemin d’achat", async () => {
	const s = await fixture({ energy: 0, balance: 100, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.account.purchaseResponses.push({ throws: true });
	const run = s.bot.start();
	await flush();
	assert.equal(s.purchases.length, 1);
	assert.equal(purchaseLedger(s).pending.type, "EnergyCapacity");
	await s.advance(15000);
	assert.equal(s.purchases.length, 1);
	s.bot.stop();
	await run;
});

test("une transaction ancienne avec solde divergent s’affiche et peut être rapprochée une seule fois", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 4000, cost: 50, accepted: true };
	const s = await fixture({ energy: 0, capacity: 1290, balance: 810, ledger: JSON.stringify({ spent: 15350, pending }) });
	const diagnostic = s.node("auto-diagnostic");
	assert.match(diagnostic.textContent, /HTTP 200/);
	assert.match(diagnostic.textContent, /avant 800 Pixels \/ attendu 750 Pixels \/ observé 810 Pixels/);
	assert.match(diagnostic.textContent, /avant 1\s285 \/ attendu 1\s290 \/ observé 1\s290/);
	assert.match(s.node("auto-spent").textContent, /15\s350 Pixels/);
	assert.equal(s.node("auto-reconcile").hidden, false);
	await assert.rejects(() => s.bot.buyEnergyCapacity(1), /reste à vérifier/);
	await s.node("auto-verify").events.click();
	assert.deepEqual(purchaseLedger(s).pending, pending);
	assert.equal(purchaseLedger(s).spent, 15350);
	await s.node("auto-reconcile").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(purchaseLedger(s).pending, null);
	assert.equal(purchaseLedger(s).spent, 15400);
	assert.equal(purchaseLedger(s).history.length, 1);
	assert.equal(purchaseLedger(s).history[0].resolution, "manual");
	assert.equal(purchaseLedger(s).history[0].observation.balance, 4050);
	assert.match(s.node("auto-last").textContent, /confirmé manuellement/);
	assert.equal(s.node("auto-diagnostic").hidden, true);
	await s.node("auto-reconcile").events.click();
	assert.equal(purchaseLedger(s).spent, 15400);
	assert.deepEqual(s.purchases, []);
	const restarted = await fixture({ energy: 0, capacity: 1290, balance: 810, ledger: JSON.stringify(purchaseLedger(s)) });
	assert.match(restarted.node("auto-spent").textContent, /15\s400 Pixels/);
	assert.match(restarted.node("auto-last").textContent, /confirmé manuellement/);
	assert.equal(restarted.node("auto-reconcile").hidden, true);
});

test("une réponse perdue avec débit et effet exacts exige une confirmation explicite, même après rechargement", async () => {
	const config = automatic(["EnergyCapacity"], { policy: "limited", limit: 50 });
	const s = await fixture({ energy: 0, balance: 100, settings: { automaticPurchases: config } });
	s.account.purchaseResponses.push({ throws: true, change(account) { account.capacity += 5; account.balance -= 50; } });
	const run = s.bot.start();
	await flush();
	assert.equal(purchaseLedger(s).pending.httpStatus, 0);
	assert.equal(purchaseLedger(s).spent, 0);
	s.bot.stop();
	await run;
	const restarted = await fixture({ energy: 0, capacity: 15, balance: 50, ledger: JSON.stringify(purchaseLedger(s)),
		settings: { automaticPurchases: config } });
	assert.match(restarted.node("auto-diagnostic").textContent, /réponse inconnue/);
	await restarted.node("auto-verify").events.click();
	assert.equal(purchaseLedger(restarted).spent, 0);
	assert.equal(restarted.node("auto-reconcile").hidden, false);
	await restarted.node("auto-reconcile").events.click();
	assert.equal(purchaseLedger(restarted).spent, 50);
	assert.equal(purchaseLedger(restarted).history[0].resolution, "manual");
	assert.deepEqual(restarted.purchases, []);
});

test("un refus non définitif ou une réponse perdue avec débit divergent reste bloqué", async () => {
	for (const [httpStatus, balance] of [[403, 50], [500, 50], [0, 60]]) {
		const pending = { type: "EnergyCapacity", amount: 1, before: 10, balance: 500, cost: 50, accepted: false, httpStatus };
		const s = await fixture({ energy: 0, capacity: 15, balance, ledger: JSON.stringify({ spent: 100, pending }) });
		await s.node("auto-verify").events.click();
		assert.equal(s.node("auto-reconcile").hidden, true);
		await s.node("auto-reconcile").events.click();
		assert.deepEqual(purchaseLedger(s).pending, pending);
		assert.equal(purchaseLedger(s).spent, 100);
		assert.deepEqual(s.purchases, []);
	}
});

test("la vérification manuelle refusée par l’utilisateur ou sans données fiables conserve le journal", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 10, balance: 500, cost: 50, accepted: true };
	const journal = JSON.stringify({ spent: 100, pending, history: [{ type: "EnergyCapacity", resolution: "confirmed", resolvedAt: 1 }] });
	const s = await fixture({ energy: 0, capacity: 15, balance: 60, ledger: journal, allow: false });
	await s.node("auto-reconcile").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	s.account.status = 503;
	await s.node("auto-verify").events.click();
	assert.match(s.node("auto-diagnostic").textContent, /HTTP 503/);
	assert.match(s.node("auto-diagnostic").textContent, /observé inconnu/);
	assert.equal(s.node("auto-reconcile").hidden, true);
	s.account.status = 200;
	s.account.id = 8; // réponse d’un compte différent
	await s.node("auto-verify").events.click();
	assert.equal(s.node("auto-reconcile").hidden, true);
	assert.match(s.node("auto-diagnostic").textContent, /réponse correspond à un autre compte/);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	assert.deepEqual(s.purchases, []);
});

test("la vérification attend le verrou et ne peut pas rapprocher une transaction d’un compte quitté", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 10, balance: 500, cost: 50, accepted: true };
	const journal = JSON.stringify({ spent: 100, pending });
	const s = await fixture({ energy: 0, capacity: 15, balance: 50, ledger: journal });
	const release = s.holdPurchaseLock();
	await s.node("auto-verify").events.click();
	assert.match(s.node("auto-message").textContent, /déjà en cours/);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	release();
	let finish;
	s.account.delayedReads = [new Promise((resolve) => { finish = resolve; })];
	const verify = s.node("auto-verify").events.click();
	await flush();
	s.setAccountId(8);
	finish();
	await verify;
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_8"), null);
	assert.deepEqual(s.purchases, []);
});

test("une recharge estimée par le temps ne prouve pas une recharge achetée", async () => {
	const pending = { type: "Energy", amount: 1, before: 0, balance: 50, cost: 10, accepted: true };
	const s = await fixture({ energy: 0, capacity: 100, balance: 0, ledger: JSON.stringify({ spent: 0, pending }) });
	s.account.date = new Date(1600 * 1000).toUTCString();
	await s.node("auto-verify").events.click();
	assert.match(s.node("auto-diagnostic").textContent, /avant 0 \/ attendu 20 \/ observé 0/);
	assert.equal(s.node("auto-reconcile").hidden, true);
	assert.equal(purchaseLedger(s).spent, 0);
	s.account.energy = 20;
	await s.node("auto-verify").events.click();
	assert.equal(purchaseLedger(s).spent, 10);
	assert.equal(purchaseLedger(s).history[0].resolution, "confirmed");
	assert.deepEqual(s.purchases, []);
});

test("un refus explicite est enregistré sans dépense et le délai serveur est conservé", async () => {
	const s = await fixture({ energy: 0, balance: 100, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.account.purchaseResponses.push({ status: 429, headers: { "Retry-After": "30" } });
	const run = s.bot.start();
	await flush();
	const ledger = purchaseLedger(s);
	assert.equal(ledger.spent, 0);
	assert.equal(ledger.pending, null);
	assert.equal(ledger.history[0].httpStatus, 429);
	assert.equal(ledger.history[0].resolution, "refused");
	assert.ok(ledger.retryAt > 0);
	s.bot.stop();
	await run;
	await assert.rejects(() => s.bot.buyEnergyCapacity(1), /délai imposé/);
	assert.equal(s.purchases.length, 1);
});

test("une erreur de stockage ne réinitialise pas le journal et interdit l’envoi", async () => {
	const journal = JSON.stringify({ spent: 100, pending: null });
	const s = await fixture({ energy: 0, balance: 100, ledger: journal, settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.storage.purchaseReadError = true;
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	s.bot.stop();
	await run;
	s.storage.purchaseReadError = false;
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	s.storage.purchaseWriteError = true;
	const retry = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	s.bot.stop();
	await retry;
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
});

test("le cas réel historique de la v1.1.17 est archivé sans débit fictif ni réactivation", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 294 * 5, cost: 50 };
	const config = automatic(["EnergyCapacity"], { reserve: 12 });
	const s = await fixture({ energy: 0, capacity: 1290, balance: 810, ledger: JSON.stringify({ spent: 15350, pending }),
		settings: { automaticPurchases: config, drawingStrategy: "top-down", maxBatchSize: 13 } });
	assert.match(s.node("auto-diagnostic").textContent, /avant 294 Pixels \/ attendu 244 Pixels \/ observé 810 Pixels/);
	assert.match(s.node("auto-diagnostic").textContent, /avant 1\s285 \/ attendu 1\s290 \/ observé 1\s290/);
	assert.match(s.node("auto-diagnostic").textContent, /réponse inconnue/);
	assert.equal(s.node("auto-reconcile").hidden, true);
	assert.equal(s.node("auto-archive").hidden, false);
	assert.equal(s.node("auto-uncertain").textContent, "50 Pixels");
	await s.node("auto-verify").events.click();
	assert.deepEqual(purchaseLedger(s).pending, pending);
	await s.node("auto-archive").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.match(s.confirmations[0], /Résultat indéterminé/);
	const ledger = purchaseLedger(s);
	assert.equal(ledger.spent, 15350);
	assert.equal(ledger.pending, null);
	assert.equal(ledger.suspended, true);
	assert.equal(ledger.history.length, 1);
	const archived = ledger.history[0];
	for (const [key, value] of Object.entries(pending)) assert.equal(archived[key], value);
	assert.equal(archived.resolution, "indeterminate");
	assert.ok(archived.resolvedAt >= archived.observation.observedAt);
	assert.equal(archived.observation.balance, 810 * 5);
	assert.equal(archived.observation.expectedBalance, 244 * 5);
	assert.equal(archived.observation.expected, 1290);
	assert.equal(archived.observation.observed, 1290);
	assert.equal(archived.observation.exactDebit, false);
	assert.equal(s.node("auto-spent").textContent, "15 350 Pixels");
	assert.equal(s.node("auto-uncertain").textContent, "50 Pixels");
	assert.match(s.node("auto-archived").textContent, /Résultat indéterminé/);
	assert.equal(s.node("auto-resume").hidden, false);
	assert.equal(s.node("auto-archive").hidden, true);
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	const stored = JSON.parse(s.storage.getItem(settingsKey));
	assert.equal(stored.automaticPurchases.accountId, null);
	assert.equal(stored.automaticPurchases.reserve, 12);
	assert.equal(stored.drawingStrategy, "top-down");
	assert.equal(stored.maxBatchSize, 13);
	await s.node("auto-archive").events.click();
	assert.deepEqual(purchaseLedger(s), ledger);
	await assert.rejects(() => s.bot.buyEnergyCapacity(1), /suspendus après archivage/);
	assert.deepEqual(s.purchases, []);
	const restarted = await fixture({ energy: 0, capacity: 1290, balance: 810, ledger: JSON.stringify(ledger), settings: stored });
	assert.equal(restarted.node("auto-uncertain").textContent, "50 Pixels");
	assert.match(restarted.node("auto-archived").textContent, /attendu 244 Pixels \/ observé 810 Pixels/);
	assert.equal(restarted.node("auto-resume").hidden, false);
	const run = restarted.bot.start();
	await flush();
	assert.deepEqual(restarted.purchases, []);
	assert.equal(restarted.node("auto-resume").disabled, true);
	restarted.bot.stop();
	await run;
	await restarted.node("auto-resume").events.click();
	assert.equal(restarted.confirmations.length, 1);
	assert.deepEqual(restarted.purchases, []);
	assert.equal(purchaseLedger(restarted).suspended, false);
	assert.equal(purchaseLedger(restarted).spent, 15350);
	assert.deepEqual(purchaseLedger(restarted).history, ledger.history);
	assert.equal(restarted.bot.settings().automaticPurchases.accountId, 7);
	const painting = restarted.bot.start();
	await flush();
	assert.equal(restarted.purchases.length, 1);
	assert.equal(restarted.account.capacity, 1295);
	assert.equal(restarted.account.balance, 760);
	assert.equal(purchaseLedger(restarted).spent, 15400);
	assert.equal(purchaseLedger(restarted).history[1].before, 1290);
	assert.deepEqual(purchaseLedger(restarted).history[0], archived);
	restarted.bot.stop();
	await painting;
});

test("la migration v1.1.18 conserve toutes les écritures et réserve le coût incertain dans le plafond limité", async () => {
	const previous = { type: "EnergyCapacity", amount: 1, balance: 1000, before: 1280, cost: 50,
		accepted: true, httpStatus: 200, resolvedAt: 123, resolution: "confirmed", observation: { expected: 1285, observed: 1285 } };
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50, accepted: false,
		httpStatus: 0, startedAt: 456 };
	const config = automatic(["EnergyCapacity"], { policy: "limited", limit: 15400 });
	const s = await fixture({ energy: 0, capacity: 1290, balance: 810,
		ledger: JSON.stringify({ spent: 15350, pending, history: [previous], retryAt: 1 }),
		settings: { automaticPurchases: config } });
	await s.node("auto-archive").events.click();
	assert.equal(purchaseLedger(s).retryAt, 1);
	assert.deepEqual(purchaseLedger(s).history[0], previous);
	assert.equal(purchaseLedger(s).history[1].startedAt, 456);
	assert.equal(purchaseLedger(s).history[1].httpStatus, 0);
	await s.node("auto-resume").events.click();
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	assert.match(s.node("auto-message").textContent, /plafond cumulé/i);
	s.bot.stop();
	await run;
	assert.equal(purchaseLedger(s).spent, 15350);
	assert.equal(purchaseLedger(s).history.length, 2);
});

test("un refus explicite, une lecture invalide ou un résultat désormais confirmable ne permet pas l’archivage", async () => {
	const base = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50 };
	for (const status of [401, 402, 403, 429, 500]) {
		const pending = { ...base, httpStatus: status, accepted: false };
		const journal = JSON.stringify({ spent: 15350, pending });
		const s = await fixture({ capacity: 1290, balance: 810, ledger: journal });
		assert.equal(s.node("auto-archive").hidden, true);
		await s.node("auto-archive").events.click();
		assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
		assert.equal(s.confirmations.length, 0);
		assert.deepEqual(s.purchases, []);
	}
	const journal = JSON.stringify({ spent: 15350, pending: base });
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journal });
	assert.equal(s.node("auto-archive").hidden, false);
	s.account.status = 503;
	await s.node("auto-archive").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	s.account.status = 200;
	s.account.id = 8;
	await s.node("auto-archive").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	const confirmed = await fixture({ capacity: 1290, balance: 244,
		ledger: JSON.stringify({ spent: 15350, pending: { ...base, accepted: true } }) });
	assert.equal(confirmed.node("auto-archive").hidden, true);
	await confirmed.node("auto-archive").events.click();
	assert.equal(purchaseLedger(confirmed).spent, 15350);
	assert.ok(purchaseLedger(confirmed).pending);
	assert.equal(confirmed.confirmations.length, 0);
});

test("l’archivage annulé, le verrou occupé et un changement de compte conservent la transaction", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50 };
	const journal = JSON.stringify({ spent: 15350, pending });
	const s = await fixture({ capacity: 1290, balance: 810, ledger: journal, allow: false });
	await s.node("auto-archive").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	const release = s.holdPurchaseLock();
	await s.node("auto-archive").events.click();
	assert.match(s.node("auto-message").textContent, /déjà en cours/);
	assert.equal(s.confirmations.length, 1);
	release();
	let finish;
	s.account.delayedReads = [new Promise((resolve) => { finish = resolve; })];
	const archive = s.node("auto-archive").events.click();
	await flush();
	s.setAccountId(8);
	finish();
	await archive;
	assert.equal(s.confirmations.length, 1);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_8"), null);
	assert.deepEqual(s.purchases, []);
});

test("la suspension survit à une autorisation obsolète et la reprise requiert un consentement distinct", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50 };
	const config = automatic(["EnergyCapacity"]);
	const first = await fixture({ capacity: 1290, balance: 810, ledger: JSON.stringify({ spent: 15350, pending }),
		settings: { automaticPurchases: config } });
	await first.node("auto-archive").events.click();
	const archived = JSON.stringify(purchaseLedger(first));
	// Un autre onglet peut encore avoir enregistré l’ancienne autorisation.
	const s = await fixture({ energy: 0, capacity: 1290, balance: 810, ledger: archived, allow: false,
		settings: { automaticPurchases: config } });
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	assert.match(s.node("auto-message").textContent, /réautorisation explicite/i);
	await s.node("auto-resume").events.click();
	assert.equal(s.confirmations.length, 0);
	s.bot.stop();
	await run;
	await s.node("auto-resume").events.click();
	assert.equal(s.confirmations.length, 1);
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), archived);
	assert.deepEqual(s.purchases, []);
});

test("la réautorisation respecte le verrou, le délai serveur et les réglages partagés", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50 };
	const retryAt = Date.now() + 60000;
	const s = await fixture({ energy: 0, capacity: 1290, balance: 810,
		ledger: JSON.stringify({ spent: 15350, pending, retryAt }), settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	await s.node("auto-archive").events.click();
	const archived = JSON.stringify(purchaseLedger(s));
	await s.node("auto-resume").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), archived);
	assert.equal(s.confirmations.length, 1);
	s.elapse(61000);
	const release = s.holdPurchaseLock();
	await s.node("auto-resume").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), archived);
	assert.equal(s.confirmations.length, 1);
	release();
	const settingsFromOtherTab = JSON.parse(s.storage.getItem(settingsKey));
	settingsFromOtherTab.drawingStrategy = "left-right";
	s.storage.setItem(settingsKey, JSON.stringify(settingsFromOtherTab));
	await s.node("auto-resume").events.click();
	assert.equal(s.confirmations.length, 2);
	assert.equal(purchaseLedger(s).suspended, false);
	assert.equal(purchaseLedger(s).retryAt, retryAt);
	assert.equal(JSON.parse(s.storage.getItem(settingsKey)).drawingStrategy, "left-right");
	assert.deepEqual(s.purchases, []);
});

test("une recharge et la même couleur archivées restent protégées contre la répétition", async () => {
	for (const type of ["Energy", "ExtraColor"]) {
		const amount = type === "Energy" ? 1 : 0x123456;
		const pending = { type, amount, before: type === "Energy" ? 0 : null, balance: 1470,
			cost: type === "Energy" ? 10 : 100, httpStatus: 0 };
		const s = await fixture({ energy: 0, capacity: 1290, balance: 810, pixels: 1,
			template: new Uint8Array(type === "Energy" ? [255, 255, 255, 255] : [0x12, 0x34, 0x56, 255]),
			ledger: JSON.stringify({ spent: 15350, pending }), settings: { automaticPurchases: automatic([type]) } });
		await s.node("auto-archive").events.click();
		await s.node("auto-resume").events.click();
		if (type === "ExtraColor") await assert.rejects(() => s.bot.buyColor("#123456"), /pourrait répéter/);
		const run = s.bot.start();
		await flush();
		assert.deepEqual(s.purchases, []);
		assert.match(s.node("auto-message").textContent, /pourrait répéter/);
		s.bot.stop();
		await run;
		assert.equal(purchaseLedger(s).history.length, 1);
	}
});

test("un achat archivé sans effet durable ne peut être repris comme une nouvelle commande", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50, httpStatus: 0 };
	const s = await fixture({ energy: 0, capacity: 1285, balance: 810, ledger: JSON.stringify({ spent: 15350, pending }),
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	await s.node("auto-archive").events.click();
	await s.node("auto-resume").events.click();
	await assert.rejects(() => s.bot.buyEnergyCapacity(1), /pourrait répéter/);
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, []);
	assert.match(s.node("auto-message").textContent, /pourrait répéter/);
	s.bot.stop();
	await run;
	assert.equal(purchaseLedger(s).history.length, 1);
	assert.equal(purchaseLedger(s).pending, null);
	assert.equal(purchaseLedger(s).spent, 15350);
});

test("une écriture impossible conserve l’achat en attente et interdit un nouvel envoi", async () => {
	const pending = { type: "EnergyCapacity", amount: 1, before: 1285, balance: 1470, cost: 50 };
	const journal = JSON.stringify({ spent: 15350, pending });
	const s = await fixture({ energy: 0, capacity: 1290, balance: 810, ledger: journal,
		settings: { automaticPurchases: automatic(["EnergyCapacity"]) } });
	s.storage.purchaseWriteError = true;
	await s.node("auto-archive").events.click();
	assert.equal(s.storage.getItem(settingsKey + "_purchases_7"), journal);
	assert.equal(s.bot.settings().automaticPurchases.accountId, null);
	await assert.rejects(() => s.bot.buyEnergyCapacity(1), /reste à vérifier/);
	assert.deepEqual(s.purchases, []);
});

test("l’absence d’un tarif exploitable bloque l’achat prioritaire", async () => {
	const s = await fixture({ pixels: 1, balance: 100, settings: {
		automaticPurchases: automatic(["EnergyCapacity", "Energy"]),
	} });
	s.shop.delete("EnergyCapacityInput");
	await s.bot.start();
	assert.deepEqual(s.purchases, []);
	assert.match(s.node("auto-message").textContent, /non vérifiable/i);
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

test("un achat du userscript et un achat depuis le site actualisent la palette et les compteurs", async () => {
	const s = await fixture({
		pixels: 3,
		template: new Uint8Array([0x12, 0x34, 0x56, 255, 0x65, 0x43, 0x21, 255, 0xAB, 0xCD, 0xEF, 255]),
	});
	await openPalette(s);
	assert.equal(s.node("count").textContent, "0 / 0");
	assert.equal(await s.bot.buyColor("#123456"), true);
	await flush();
	assert.match(s.node("palette-list").innerHTML, /#123456<\/strong> <small>Débloquée/);
	assert.equal(s.node("count").textContent, "0 / 1");
	s.account.purchaseResponses.push({ noEffect: true });
	assert.equal(await s.bot.buyColor("#654321"), false);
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

test("le tarif des achats automatiques utilise la taille normalisée d’une palette CSV", async () => {
	const s = await fixture({
		pixels: 1, balance: 0, palette: [0xFFFFFF, 0xAAAAAA, 0xBBBBBB, 0xCCCCCC, 0xDDDDDD],
		formatAccountColors: (colors) => colors.join(", "),
		template: new Uint8Array([0x12, 0x34, 0x56, 255]), settings: { automaticPurchases: automatic(["ExtraColor"]) },
	});
	const run = s.bot.start();
	await flush();
	assert.deepEqual(s.purchases, [{ type: "ExtraColor", amount: 0x123456 }]);
	assert.equal(purchaseLedger(s).spent, 0);
	await s.advance(1200);
	await s.advance(1200);
	await run;
	sizes(s, 1);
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
