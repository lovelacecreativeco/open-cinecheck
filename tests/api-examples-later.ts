// The examples of the newer addresses: gear running short, details, spreadsheets, tasks, keywords, time off, bills from
// suppliers, what customers answer, and the AI model (a stand-in on this computer). Recorded last by api-examples.ts.
import type { Ask } from './api-examples-pages.ts';

export interface Later {
	at(h: number): string; day(h: number): string;
	borrower: number; staff: number; model: number; kitModel: number; item: number;
	book(from: number, to: number, qty?: number): Promise<number>;
	sql(q: string, ...v: unknown[]): Promise<number>;
	next(): void;
	/** Saves a plugin's settings. */
	settings(plugin: string, v: Record<string, unknown>): Promise<unknown>;
	/** What the stand-in model says next. */
	model_says(v: unknown): void;
	/** As somebody signed in, not a key. */
	person(work: () => Promise<unknown>): Promise<void>;
	/** Adds a field of your own to a kind of record. */
	field(on: string, label: string): Promise<void>;
}

export async function recordLater(call: Ask, k: Later): Promise<void> {
	const { at, day } = k, of = async <T>(p: Promise<unknown>) => (await p) as T;

	// Gear running short: one more like it is unpacked, a booking wants them all, and one breaks.
	k.next();
	const more = (await of<{ item_ids: number[] }>(call('duplicateItem', { id: k.item, body: { count: 2 } }))).item_ids;
	await call('deleteItem', { id: more[1] });
	const odd = await call('addModel', { title: 'Hidden', body: { name: 'LED panle kit' } });
	await call('deleteModel', { id: odd.id });
	const twin = await call('createBorrower', { title: 'Hidden', body: { name: 'Ada Prak', email: 'ada.prak@example.org' } });
	await call('deleteBorrower', { id: twin.id });
	await k.sql("UPDATE items SET status = 'in_service', kit_id = NULL WHERE model_id = ?", k.model);
	const all = Number((await of<{ data: unknown[] }>(call('listItems', { title: 'Hidden', query: `model_id=${k.model}&limit=100` }))).data.length);
	const big = await k.book(2000, 2024, all);
	await call('shortWithoutItem', { id: more[0] });
	await k.sql("UPDATE items SET status = 'maintenance' WHERE id = ?", more[0]);
	await call('listShortages');
	await call('getWaysOut', { id: big });
	await call('listBookings', { title: 'Those with one model on them', query: `model_id=${k.model}&status=reserved&limit=1` });

	// Your own fields and the plugins' details, and whole spreadsheets.
	for (const [on, label] of [['model', 'How it is packed'], ['item', 'Bought from'], ['kit_model', 'Fits in'], ['borrower', 'Department']]) await k.field(on, label);
	await call('listDetailFields', { query: 'on=item' });
	await call('setModelDetail', { id: k.model, body: { field: 'How it is packed', value: 'Two in each case' } });
	await call('setItemDetail', { id: k.item, body: { field: 'Bought from', value: 'Harbor Supply' } });
	await call('setKitModelDetail', { id: k.kitModel, body: { field: 'Fits in', value: 'A hatchback' } });
	await call('getKitModelDetails', { id: k.kitModel });
	await call('setBorrowerDetail', { id: k.borrower, body: { field: 'Department', value: 'Lighting' } });
	await call('getBorrowerDetails', { id: k.borrower });
	await call('getSheet', { query: 'sheet=categories&file=csv' });

	// Tasks and keywords.
	const task = await call('addTask', { body: { title: 'Find a panel for the big shoot', due_on: day(1990), staff_id: k.staff, about_kind: 'booking', about_id: big } });
	await call('updateTask', { id: task.id, body: { notes: 'Eastside may have one.' } });
	await call('listTasks', { query: 'state=open' });
	await call('finishTask', { id: task.id });
	await call('reopenTask', { id: task.id });
	await call('getTask', { id: task.id });
	const weekly = await call('addTask', { title: 'One that comes back each week', body: { title: 'Charge the batteries', due_on: day(24), repeats: 'week' } });
	await call('removeTask', { id: weekly.id });
	const word = await call('addKeyword', { body: { name: 'Needs two people', set: 'Handling', note: 'Over 25 kg.' } });
	await call('putKeyword', { body: { keyword: 'Needs two people', about_kind: 'item', about_id: k.item } });
	await call('listKeywords');
	await call('listKeywordUses', { query: `about_kind=item&about_id=${k.item}` });
	await call('updateKeyword', { id: word.id, body: { name: 'Two people to lift' } });
	await call('getKeyword', { id: word.id });
	await call('takeKeyword', { body: { keyword: 'Two people to lift', about_kind: 'item', about_id: k.item } });
	await call('deleteKeyword', { id: word.id });

	// The team: when somebody can work, time off, a shift given to somebody else, and hours for the pay run.
	k.next();
	const jo = await k.sql("INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Jo Lind', 'jo@example.org', 'x', 'staff', '2026-01-05T17:00:00.000Z')");
	await call('setAvailability', { id: jo, body: { times: [{ weekday: 1, start_minute: 540, end_minute: 1020 }, { weekday: 3, start_minute: 540, end_minute: 720 }], wish_minutes: 600 } });
	await call('getAvailability', { id: jo });
	await call('addScheduledShift', { title: 'Hidden', body: { staff_id: k.staff, place: 'counter', weekday: 1, start_minute: 600, end_minute: 720 } });
	await call('publishSchedule', { title: 'Hidden' });
	const shift = (await of<{ data: Array<{ id: number }> }>(call('listScheduledShifts', { title: 'Hidden' }))).data.at(-1)!.id;
	await call('moveScheduledShift', { id: shift, body: { staff_id: jo } });
	const off = await call('askTimeOff', { body: { staff_id: jo, kind: 'vacation', from: day(1200), to: day(1296), note: 'A wedding.' } });
	await call('listTimeOff', { query: 'status=asked' });
	await call('approveTimeOff', { id: off.id, body: { answer: 'Have a good time.' } });
	await call('getTimeOff', { id: off.id });
	await call('listTimeOffBalances', { query: `year=${day(1200).slice(0, 4)}` });
	await call('cancelTimeOff', { id: off.id });
	const no = await call('askTimeOff', { title: 'Another', body: { staff_id: jo, kind: 'personal', from: day(1400) } });
	await call('declineTimeOff', { id: no.id, body: { answer: 'We count stock that day.' } });
	await k.sql('INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (?, ?, ?)', jo, at(-30), at(-26));
	await call('approveHours', { body: { from: day(-72), to: day(-24), staff_id: jo } });
	await call('reopenHours', { body: { from: day(-72), to: day(-24), staff_id: jo } });
	const room = await call('addRoom', { title: 'Hidden', body: { name: 'Edit bay' } });
	await call('updateRoom', { id: room.id, body: { name: 'Edit bay 1', notes: 'Two screens.' } });
	await call('setRoomInUse', { id: room.id, body: { in_use: false } });
	await call('getRoom', { id: room.id });
	await call('deleteRoom', { id: room.id });

	// Orders that need a yes and come in parts, and the supplier's bill.
	k.next();
	const supplier = await call('addSupplier', { title: 'Hidden', body: { name: 'Westside Expendables', email: 'desk@westside.example', pay_days: 30 } });
	await k.settings('supply', { approve_orders: true });
	const tape = await call('addModel', { title: 'Hidden', body: { name: 'Clamps', category: 'Grip' } });
	const order = await call('createPurchaseOrder', { title: 'Hidden', body: { supplier_id: supplier.id } });
	const lined = await of<{ lines: Array<{ id: number }> }>(call('addPurchaseOrderLine', { id: order.id, title: 'Hidden', body: { model_id: tape.id, qty: 12, unit_cents: 1450 } }));
	await call('approvePurchaseOrder', { id: order.id });
	await call('reopenPurchaseOrder', { id: order.id });
	await call('approvePurchaseOrder', { id: order.id, title: 'Hidden' });
	await call('sendPurchaseOrder', { id: order.id, title: 'Hidden' });
	await call('receivePartOfPurchaseOrder', { id: order.id, body: { line_id: lined.lines[0].id, qty: 8 } });
	await call('closePurchaseOrder', { id: order.id });
	const lamps = await of<{ id: number; lines: Array<{ id: number }> }>(call('addPurchaseOrderLine', {
		id: (await call('createPurchaseOrder', { title: 'Hidden', body: { supplier_id: supplier.id } })).id, title: 'Hidden', body: { description: 'Lamps', qty: 4, unit_cents: 2200 }
	}));
	const shoot = await k.book(2100, 2148);
	await call('setPurchaseOrderLineBooking', { id: lamps.id, body: { line_id: lamps.lines[0].id, booking_id: shoot } });

	// What that booking earns.
	k.next();
	await call('setGearCost', { body: { model_id: k.model, day_cents: 900 } });
	await call('fillGearCosts', { body: { percent: 10 } });
	await call('listGearCosts');
	const permit = await call('addJobCost', { body: { booking_id: shoot, label: 'Street permit', cents: 8500 } });
	await call('listJobCosts', { query: `booking_id=${shoot}` });
	await call('getJobCost', { id: permit.id });
	await call('getJobResult', { id: shoot });
	await call('useTodaysGearCosts', { id: shoot });
	await call('listJobResults', { query: 'status=reserved&limit=1' });
	await call('deleteJobCost', { id: permit.id });
	k.next();
	const bill = await call('addSupplierBill', { body: { supplier_id: supplier.id, number: 'WE-2207', what: 'Clamps, 8 of 12', billed_on: day(0), net_cents: 11_600, order_id: order.id } });
	await call('updateSupplierBill', { id: bill.id, body: { tax_cents: 1_044 } });
	await k.sql("UPDATE p_supply_bills SET file_name = 'WE-2207.pdf', file_type = 'application/pdf', file_b64 = ? WHERE id = ?", Buffer.from('%PDF-1.7\n%made up\n').toString('base64'), bill.id);
	await call('getSupplierBillPaper', { id: bill.id });
	await call('approveSupplierBill', { id: bill.id });
	await call('paySupplierBill', { id: bill.id, body: { amount_cents: 6_000, how: 'Bank transfer' } });
	await call('listSupplierBills', { query: 'status=open' });
	await call('getSupplierBill', { id: bill.id });
	const wrong = await call('addSupplierBill', { title: 'One typed twice', body: { supplier_id: supplier.id, number: 'WE-2207-B', billed_on: day(0), net_cents: 100 } });
	await call('deleteSupplierBill', { id: wrong.id });
	const old = await call('addSupplierBill', { title: 'Hidden', body: { supplier_id: supplier.id, number: 'WE-2190', billed_on: day(0), net_cents: 900 } });
	await call('approveSupplierBill', { id: old.id, title: 'Hidden' });
	await call('voidSupplierBill', { id: old.id, body: { why: 'They sent a new one.' } });

	// What customers answer.
	k.next();
	const drafted = async (qty: number) => {
		const q = await call('createQuote', { title: 'Hidden', body: { borrower_id: k.borrower, pickup_at: at(2200), return_at: at(2248), valid_until: day(2100) } });
		await call('addQuoteLine', { id: q.id, title: 'Hidden', body: { label: 'Technician', qty, days: 2, rate_cents: 45000 } });
		return q.id;
	};
	const quote = await drafted(1);
	await call('updateQuote', { id: quote, body: { valid_until: day(2150), note: 'Parking is on us.' } });
	await call('sendQuote', { id: quote, title: 'Hidden' });
	const asked = (kind: string, id: number, words: string) => k.sql('INSERT INTO p_pricing_asks (kind, doc_id, words, at) VALUES (?, ?, ?, ?)', kind, id, words, at(0));
	await asked('quote', quote, 'Could we have a second technician?');
	await call('settleQuoteChange', { id: quote });
	await call('acceptQuote', { id: quote });
	const booked = await k.book(2200, 2248);
	await call('linkQuoteToBooking', { id: quote, body: { booking_id: booked } });
	const refused = await drafted(2);
	await call('sendQuote', { id: refused, title: 'Hidden' });
	await call('declineQuote', { id: refused });
	await call('listPaymentMethods');
	const made = await call('createInvoice', { title: 'Hidden', body: { booking_id: booked } });
	await call('addInvoiceCharge', { id: made.id, title: 'Hidden', body: { kind: 'other', label: 'Late opening', amount_cents: 9000 } });
	await call('issueInvoice', { id: made.id, title: 'Hidden' });
	await call('recordPayment', { id: made.id, title: 'Hidden', body: { amount_cents: 2000, how: 'cash' } });
	const slip = (await of<{ data: Array<{ id: number; payment_id: number }> }>(call('listReceipts', { query: `invoice_id=${made.id}` }))).data[0];
	await call('getReceiptPdf', { id: slip.id });
	await call('removePayment', { id: made.id, body: { payment_id: slip.payment_id } });
	const contract = await call('makeContract', { title: 'Hidden', body: { booking_id: booked } });
	await asked('contract', contract.id, 'We are a company now: Park Films LLC.');
	await call('settleContractChange', { id: contract.id });
	await call('recordContractSignature', { id: contract.id, body: { name: 'Ada Park' } });

	// A deal and what came of it, and what a project came to.
	k.next();
	const deal = await call('addDeal', { title: 'Hidden', body: { name: 'Park Films, spring' } });
	await call('linkDeal', { id: deal.id, body: { kind: 'quote', record_id: quote } });
	const link = (await of<{ data: Array<{ id: number }> }>(call('listDealLinks', { query: `deal_id=${deal.id}` }))).data[0];
	await call('unlinkDeal', { id: link.id });
	const project = await call('createProject', { title: 'Hidden', body: { name: 'Park spot', type: 'Commercial', borrower_id: k.borrower } });
	await call('attachBooking', { id: project.id, title: 'Hidden', body: { booking_id: booked, name: 'Shoot' } });
	await call('addProjectCost', { id: project.id, title: 'Hidden', body: { label: 'Parking permit', amount_cents: 3500 } });
	await call('getProjectResult', { id: project.id });

	// An incident followed to its repair.
	const broke = await call('reportIncident', { title: 'Hidden', body: { kind: 'damage', summary: 'The dimmer sticks.', item_id: more[0] } });
	await call('assignIncident', { id: broke.id, body: { staff_id: k.staff } });
	await call('linkIncident', { id: broke.id, body: { booking_id: booked } });
	const repair = await call('openRepair', { id: broke.id, title: 'Hidden', body: { repairer: 'supplier', repairer_name: 'Westside Expendables', estimate_cents: 8500 } });
	await call('getRepairPdf', { id: repair.id });
	await k.person(async () => {
		await call('quoteRepair', { id: repair.id });
		await call('orderRepair', { id: repair.id });
	});
	const slipUp = await call('reportIncident', { title: 'Hidden', body: { kind: 'problem', summary: 'Wrong item.', item_id: k.item, anyway: true } });
	await call('deleteIncident', { id: slipUp.id });

	// Who may sign in to their own page.
	await call('inviteToPortal', { id: k.borrower });
	await call('getPortalAccess', { id: k.borrower });
	await call('signOutOfPortal', { id: k.borrower });
	await call('shutOutOfPortal', { id: k.borrower });
	await call('letIntoPortal', { id: k.borrower });

	// The AI model you connected.
	const mail = 'Hi, can we have two LED panel kits from Friday 10 AM to Monday? One of the last ones flickered. Rosa';
	k.model_says({ answer: 'Rosa wants two LED panel kits from Friday to Monday, and says one flickered last time.' });
	await call('askAi', { body: { question: 'Sum this up in one sentence.', text: mail } });
	k.model_says({ yes: true, why: 'She says one of them flickered.' });
	await call('checkWithAi', { body: { question: 'Does this report a problem with gear?', text: mail } });
	k.model_says({ number: 1, why: 'She asks for two kits on days she names.' });
	await call('classifyWithAi', { body: { text: mail, choices: ['Asks for gear', 'A problem with gear', 'Something else'] } });
	k.model_says({ borrower_name: 'Rosa', pickup_day: 'friday', pickup_time: '10:00', return_day: 'monday', return_time: '10:00', items: [{ id: `m${k.model}`, qty: 2, asked: 'two LED panel kits' }] });
	await call('findGearWithAi', { body: { text: mail } });
	await call('draftBookingWithAi', { body: { text: mail, from: 'rosa@northlight.example', subject: 'Panels for the weekend' } });

	// Who worked on it, how long, and what an hour of them costs.
	await call('setStaffCost', { body: { staff_id: k.staff, pay_cents: 2400, extra_percent: 18 } });
	await call('listStaffCosts');
	await call('startBookingTimer', { body: { booking_id: booked, staff_id: k.staff, work: 'prep' } });
	await call('stopBookingTimer', { body: { staff_id: k.staff } });
	const worked = await call('addBookingTime', { body: { booking_id: booked, staff_id: k.staff, minutes: 35, work: 'prep', day: '2026-12-10' } });
	await call('listBookingTime', { query: `booking_id=${booked}` });
	await call('getBookingTime', { id: worked.id });
	await call('changeBookingTime', { id: worked.id, body: { minutes: 40, note: 'Two lenses swapped' } });
	await call('deleteBookingTime', { id: worked.id });
}
