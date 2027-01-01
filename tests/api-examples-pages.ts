// The examples of the addresses made from plugins' own pages (src/lib/page-api.ts), in the order a day goes: gear breaks,
// a customer rings, a project is planned, a quote becomes an invoice. Recorded with the rest by api-examples.ts.
type Json = Record<string, unknown>;
export type Ask = (op: string, x?: { id?: number; query?: string; body?: Json; title?: string }) => Promise<Json & { id: number }>;
/** The plugins these addresses belong to, switched on once everything else has been recorded. */
export const PAGE_PLUGINS = [
	'maintenance', 'holds', 'crm', 'projects', 'supply', 'rooms', 'packages', 'certifications', 'insurance', 'staffing', 'hours',
	'productions', 'workflows', 'dashboards', 'mailbox', 'vehicles', 'crew', 'audits', 'handoff', 'tasks', 'keywords', 'assistant',
	'label-stocks', 'profit', 'time-tracking', 'booking-time'
];

export interface Known {
	at(h: number): string; day(h: number): string;
	borrower: number; staff: number; item: number; other: number; kit: number; model: number; kitModel: number; service: number; production: number; closed: string;
	/** A booking of the model's, `from` to `to` hours from now. */
	book(from: number, to: number): Promise<number>;
	/** Straight to the sample’s own database, for what no address does. */
	sql(q: string, ...v: unknown[]): Promise<number>;
	/** Starts a workflow by hand without showing it. */
	start(flow: number): Promise<number>;
	/** Lets a workflow’s run go on, as the program does each minute. */
	goOn(run: number): Promise<void>;
	/** The next key: one may ask only so often a minute. */
	next(): void;
	/** Connects a mailbox to the person signed in, with a conversation in it, and answers its number. */
	mailbox(): Promise<number>;
	/** As somebody signed in, not a key. */
	person(work: () => Promise<unknown>): Promise<void>;
}

export async function recordPages(call: Ask, k: Known): Promise<void> {
	const { at, day } = k, first = async (op: string, query = '') => ((await call(op, { query })) as unknown as { data: Array<{ id: number }> }).data[0]?.id;

	// Gear that breaks.
	const job = await k.book(240, 288);
	const broke = await call('reportIncident', { body: { kind: 'damage', summary: 'Cracked corner, still lights.', item_id: k.item, booking_id: job } });
	await call('listIncidents', { query: 'status=open' });
	await call('getIncident', { id: broke.id });
	await call('setIncidentPart', { id: broke.id, body: { part: 'Frame' } });
	await call('addIncidentNote', { id: broke.id, body: { text: 'Asked for a price on the frame.' } });
	await call('setIncidentStatus', { id: broke.id, body: { status: 'investigating' } });
	const repair = await call('openRepair', { id: broke.id, body: { repairer: 'supplier', repairer_name: 'Light Works', estimate_cents: 8500, due_on: day(120) } });
	await call('updateRepair', { id: repair.id, body: { actual_cents: 7900, parts: 'One corner' } });
	await call('listRepairs', { query: `incident_id=${broke.id}` });
	await call('getRepair', { id: repair.id });
	await call('chargeRepair', { id: repair.id, body: { amount_cents: 7900 } });
	await call('setRepairStatus', { id: repair.id, body: { status: 'done' } });
	await call('flagItem', { id: k.other, body: { note: 'Fan is loud. Look at it before it goes out.' } });
	await call('listGearFlags');
	await call('clearItemFlag', { id: k.other });
	await call('logService', { body: { item_id: k.other, kind: 'service', note: 'Fan cleaned.' } });
	await call('listServices');
	await call('setServiceInterval', { body: { model_id: k.model, checkouts: 20, days: 180 } });

	// The roll in the label printer: two labels side by side.
	const roll = await call('addLabelStock', {
		body: {
			kind: 'roll', name: 'Two across, 1.5 × 0.75', label_width: 1.5, label_height: 0.75, across: 2, gap_across: 0.125, left: 0.0625,
			roll_width: 3.25, bottom: 0.125, dpi: 203, qr_size: 0.6, prints_code: true, prints_name: true
		}
	});
	await call('listLabelStocks');
	await call('getLabelStock', { id: roll.id });
	await call('changeLabelStock', { id: roll.id, body: { dpi: 300 } });
	await call('getLabelStockTest', { id: roll.id });
	await call('deleteLabelStock', { id: roll.id });

	// Who may borrow what.
	const hold = await call('placeHold', { body: { borrower_id: k.borrower, until: day(72), note: 'Two late returns this month.' } });
	await call('listHolds', { query: `borrower_id=${k.borrower}` });
	await call('getHold', { id: hold.id });
	await call('liftHold', { id: hold.id });
	const strike = await call('addStrike', { body: { borrower_id: k.borrower, points: 1 } });
	await call('listStrikes');
	await call('removeStrike', { id: strike.id });
	// A booking passed on. What a key asks for waits for a person's yes.
	const passed = await k.book(340, 360), taker = await k.sql("INSERT INTO borrowers (name, email, created_at) VALUES ('Ravi Shah', 'ravi@example.org', '2026-12-01T17:00:00.000Z')");
	const wish = { booking_id: passed, to_borrower_id: taker, planned_at: at(342), note: 'They meet at the loading dock.' };
	const give = await call('askHandoff', { body: wish });
	await call('listHandoffs');
	await call('denyHandoff', { id: give.id });
	const redo = await call('askHandoff', { title: 'Hidden', body: wish });
	await k.person(() => call('approveHandoff', { id: redo.id }));
	await call('cancelHandoff', { id: redo.id });
	const handed = await call('askHandoff', { title: 'Hidden', body: wish });
	await k.person(() => call('approveHandoff', { title: 'Hidden', id: handed.id }));
	await call('completeHandoff', { id: handed.id });
	await call('getHandoff', { id: handed.id });
	const cert = await call('addCertification', { body: { name: 'Drone pilot', months: 24 } });
	await call('listCertifications');
	const grant = await call('grantCertification', { body: { borrower_id: k.borrower, certification_id: cert.id, on: day(0) } });
	await call('listCertificationGrants');
	await call('revokeCertification', { id: grant.id });
	const cover = await call('addInsuranceCertificate', { body: { borrower_id: k.borrower, insurer: 'Harbor Mutual', policy: 'HM-20417', coverage_cents: 100_000_000, expires_on: day(4000) } });
	await call('listInsuranceCertificates');
	await call('getInsuranceCertificate', { id: cover.id });
	await call('removeInsuranceCertificate', { id: cover.id });

	// A new customer.
	const company = await call('addCompany', { body: { name: 'Northlight Films', email: 'office@northlight.example', phone: '555 0143' } });
	await call('updateCompany', { id: company.id, body: { address: '12 Mill Street\nPortland' } });
	await call('listCompanies', { query: 'q=north' });
	await call('getCompany', { id: company.id });
	const contact = await call('addContact', { body: { name: 'Rosa Lind', role: 'Producer', email: 'rosa@northlight.example', company_id: company.id } });
	await call('updateContact', { id: contact.id, body: { phone: '555 0144' } });
	await call('listContacts', { query: `company_id=${company.id}` });
	await call('getContact', { id: contact.id });
	await call('addCompanyNote', { id: company.id, body: { text: 'Shoots a series in the spring. Call in January.' } });
	await call('addContactNote', { id: contact.id, body: { text: 'Prefers email.' } });
	await call('listCrmNotes', { query: `contact_id=${contact.id}` });
	k.next();
	const deal = await call('addDeal', { body: { name: 'Spring series, two weeks', contact_id: contact.id, value_cents: 480000, close_on: day(24 * 21) } });
	const stages = (await call('listDealStages')) as unknown as { data: Array<{ id: number; name: string }> }, stageOf = (n: string) => stages.data.find((x) => x.name === n)!.id;
	await call('updateDeal', { id: deal.id, body: { value_cents: 520000 } });
	await call('addDealNote', { id: deal.id, body: { text: 'Wants the price by the day and by the week.' } });
	await call('listDealNotes', { query: `deal_id=${deal.id}` });
	await call('moveDeal', { id: deal.id, body: { stage_id: stageOf('Quote sent') } });
	await call('listDeals', { query: 'state=open' });
	await call('getDeal', { id: deal.id });
	const stage = await call('addDealStage', { body: { name: 'Waiting for dates', state: 'open' } });
	await call('updateDealStage', { id: stage.id, body: { place: 3 } });
	await call('deleteDealStage', { id: stage.id });

	// Their own mail, and one conversation the rest may see.
	const box = await k.mailbox();
	let shared = 0;
	await k.person(async () => {
		await call('listMailboxes');
		const list = (await call('listMailConversations', { id: box, query: 'limit=5' })) as unknown as { data: Array<{ id: number }> }, mail = list.data[0].id;
		await call('getMailConversation', { id: mail });
		await call('findMailAbout', { id: mail });
		shared = (await call('shareMail', { id: mail, body: { kind: 'crm_deal', id: deal.id } })).id;
		await call('answerMail', { id: mail, body: { text: 'Those weeks are free. The quote is on its way.' } });
		await call('sendMail', { id: box, body: { to: 'Rosa Lind <rosa@northlight.example>', subject: 'Your quote', text: 'Hi Rosa, here is the price for two weeks.' } });
		await call('changeMailConversation', { id: mail, body: { do: 'star' } });
	});
	await call('listMailboxes', { title: 'Refused, because a key has no mailbox' });
	await call('listSharedMail', { query: 'limit=1' });
	await call('getSharedMail', { id: shared });
	await k.person(async () => void (await call('stopSharingMail', { id: shared })));
	await call('moveDeal', { id: deal.id, title: 'And it is won', body: { stage_id: stageOf('Won') } });
	await call('deleteDeal', { id: deal.id });
	await call('deleteContact', { id: contact.id });
	await call('deleteCompany', { id: company.id });

	// A project, with a job, a van and a closing day.
	const project = await call('createProject', { body: { name: 'Harbor series', type: 'TV series', borrower_id: k.borrower } });
	await call('updateProject', { id: project.id, body: { location: 'Pier 4' } });
	await call('listProjects');
	await call('getProject', { id: project.id });
	await call('setProjectStatus', { id: project.id, body: { status: 'Confirmed' } });
	await call('addProjectJob', { id: project.id, body: { borrower_id: k.borrower, pickup_at: at(336), return_at: at(360), model_id: k.model, qty: 1, name: 'Shoot' } });
	const prep = await k.book(312, 330);
	await call('attachBooking', { id: project.id, body: { booking_id: prep, name: 'Prep' } });
	const van = await call('planDelivery', { id: prep, body: { kind: 'delivery', address: 'Pier 4', starts_at: at(312), ends_at: at(314), driver_id: k.staff, cost_cents: 4500 } });
	await call('listDeliveries', { query: `booking_id=${prep}` });
	await call('getDelivery', { id: van.id });
	await call('finishDelivery', { id: van.id });
	const back = await call('planDelivery', { id: prep, title: 'A collection', body: { kind: 'collection', address: 'Pier 4', starts_at: at(328), ends_at: at(330) } });
	await call('cancelDelivery', { id: back.id });
	await call('detachBooking', { id: project.id, body: { booking_id: prep } });
	await call('listProjectServices');
	const service = await call('defineProjectService', { body: { name: 'Technician day', unit: 'day', rate_cents: 45000, cost_cents: 30000 } });
	await call('priceProjectService', { id: service.id, body: { rate_cents: 48000, cost_cents: 30000 } });
	await call('addProjectService', { id: project.id, body: { service_id: k.service, qty: '2' } });
	await call('addProjectCost', { id: project.id, body: { label: 'Parking permit', amount_cents: 3500 } });
	const small = await call('createProject', { title: 'A small one', body: { name: 'Product stills', type: 'Commercial' } });
	await call('closeProject', { id: small.id });
	await call('reopenProject', { id: small.id });

	// Gear that isn't yours.
	const supplier = await call('addSupplier', { body: { name: 'Eastside Lighting', email: 'desk@eastside.example', pay_days: 14 } });
	await call('updateSupplier', { id: supplier.id, body: { contact: 'Milo' } });
	await call('listSuppliers');
	await call('getSupplier', { id: supplier.id });
	const extra = await call('createSubrental', { body: { supplier_id: supplier.id, model_id: k.model, qty: 2, start_at: at(400), end_at: at(450), cost_cents: 12_000 } });
	await call('listSubrentals', { query: 'status=planned' });
	await call('getSubrental', { id: extra.id });
	await call('receiveSubrental', { id: extra.id, body: { serials: 'ES-1\nES-2' } });
	await call('returnSubrental', { id: extra.id });
	const spare = await call('createSubrental', {
		title: 'One that isn’t needed after all',
		body: { supplier_id: supplier.id, model_id: k.model, qty: 1, start_at: at(500), end_at: at(510), cost_cents: 6000 }
	});
	await call('cancelSubrental', { id: spare.id });
	const order = await call('createPurchaseOrder', { body: { supplier_id: supplier.id, note: 'Leave at the back door.' } });
	const lined = (await call('addPurchaseOrderLine', { id: order.id, body: { description: 'Gaffer tape, black', qty: 12, unit_cents: 1450 } })) as unknown as { lines: Array<{ id: number }> };
	await call('addPurchaseOrderLine', { id: order.id, title: 'Gear from the catalog', body: { model_id: k.model, qty: 1, unit_cents: 89_900 } });
	await call('removePurchaseOrderLine', { id: order.id, body: { line_id: lined.lines[0].id } });
	await call('listPurchaseOrders');
	await call('getPurchaseOrder', { id: order.id });
	await call('getPurchaseOrderPdf', { id: order.id });
	await call('sendPurchaseOrder', { id: order.id });
	await call('receivePurchaseOrder', { id: order.id });
	await call('payPurchaseOrder', { id: order.id });
	const wrong = await call('createPurchaseOrder', { title: 'One to cancel', body: { supplier_id: supplier.id } });
	await call('cancelPurchaseOrder', { id: wrong.id });
	k.next();

	// A quote, its invoice and its contract.
	const quote = await call('createQuote', { body: { borrower_id: k.borrower, pickup_at: at(600), return_at: at(648), valid_until: day(500) } });
	const priced = (await call('addQuoteLine', { id: quote.id, body: { model_id: k.model, qty: 2, days: 2 } })) as unknown as { lines: Array<{ id: number }> };
	const more = (await call('addQuoteLine', {
		id: quote.id, title: 'Something in words', body: { label: 'Gels, assorted', qty: 1, days: 1, rate_cents: 2500 }
	})) as unknown as { lines: Array<{ id: number }> };
	await call('removeQuoteLine', { id: quote.id, body: { line_id: more.lines.find((l) => l.id !== priced.lines[0].id)!.id } });
	await call('listQuotes', { query: `borrower_id=${k.borrower}&limit=2` });
	await call('sendQuote', { id: quote.id });
	await call('getQuote', { id: quote.id });
	await call('getQuotePdf', { id: quote.id });
	await call('emailQuote', { id: quote.id });
	await call('invoiceFromQuote', { id: quote.id, title: 'Refused, because the customer hasn’t accepted it' });
	await k.sql("UPDATE p_pricing_quotes SET status = 'accepted', decided_at = ? WHERE id = ?", at(0), quote.id);
	await call('invoiceFromQuote', { id: quote.id });
	const bill = await call('createInvoice', { body: { booking_id: prep } });
	const charged = (await call('addInvoiceCharge', { id: bill.id, body: { kind: 'other', label: 'Late opening', amount_cents: 3000 } })) as unknown as { ok?: boolean };
	void charged;
	const withCharge = (await call('getInvoice', { id: bill.id, title: 'With the charge on it' })) as unknown as { lines: Array<{ id: number; kind: string }> };
	await call('removeInvoiceCharge', { id: bill.id, body: { line_id: withCharge.lines.find((l) => l.kind === 'other')!.id } });
	await call('recalculateInvoice', { id: bill.id });
	await call('issueInvoice', { id: bill.id });
	await call('getInvoicePdf', { id: bill.id });
	await call('getDeliveryNotePdf', { id: prep });
	await call('emailInvoice', { id: bill.id });
	await call('recordPayment', { id: bill.id, body: { amount_cents: 2000, how: 'check', reference: '1042' } });
	await call('creditInvoice', { id: bill.id, body: { amount_cents: 500, how: 'cash', reason: 'One light flickered.' } });
	const second = await call('createInvoice', { title: 'For another booking', body: { booking_id: await k.book(700, 724) } });
	await call('makeProforma', { id: second.id });
	await call('getProformaPdf', { id: second.id });
	const third = await call('createInvoice', { title: 'One made by mistake', body: { booking_id: await k.book(730, 740) } });
	await call('issueInvoice', { id: third.id, title: 'And issued' });
	await call('voidInvoice', { id: third.id });
	const contract = await call('makeContract', { body: { booking_id: prep } });
	await call('listContracts');
	await call('getContract', { id: contract.id });
	await call('getContractPdf', { id: contract.id });
	await call('voidContract', { id: contract.id });

	// The house: packages, rooms, the schedule, the doors.
	const pack = await call('makePackage', { body: { name: 'Two-light interview', day_cents: 9500 } });
	await call('setPackageGear', { id: pack.id, body: { model_id: k.model, qty: 2 } });
	await call('setPackageGear', { id: pack.id, title: 'A kit in it too', body: { kit_model_id: k.kitModel, qty: 1 } });
	await call('takeOutOfPackage', { id: pack.id, body: { kit_model_id: k.kitModel } });
	await call('listPackages');
	await call('getPackage', { id: pack.id });
	const show = await k.book(800, 824);
	await call('addPackageToBooking', { id: show, body: { package_id: pack.id, qty: 1 } });
	await call('takePackageOffBooking', { id: show, body: { package_id: pack.id } });
	await call('removePackage', { id: pack.id });
	const audit = await call('startAudit', { body: { scope: 'all:0' } });
	await call('scanIntoAudit', { id: audit.id, body: { code: `AA${1000 + k.item}` } });
	await call('closeAudit', { id: audit.id });
	await call('listAudits', { query: 'status=closed' });
	await call('getAudit', { id: audit.id });
	await call('listAuditResults', { query: `audit_id=${audit.id}&limit=2` });
	const plan = await call('planAudit', { body: { scope: `model:${k.model}`, every: 'quarter', first_on: at(0).slice(0, 10) } });
	await call('listAuditPlans');
	await call('startPlannedAudit', { id: plan.id });
	await call('stopAuditPlan', { id: plan.id });
	const room = await call('addRoom', { body: { name: 'Studio B', notes: 'White cyc wall.' } });
	await call('listRooms');
	const wanted = await call('bookRoom', { body: { room_id: room.id, start_at: at(48), end_at: at(52), borrower_id: k.borrower, purpose: 'Screen test' } });
	await call('listRoomBookings', { query: `room_id=${room.id}` });
	await call('getRoomBooking', { id: wanted.id });
	await call('cancelRoomBooking', { id: wanted.id });
	// Two that somebody who can’t decide has asked for.
	const asks = (from: number, who: string) =>
		k.sql("INSERT INTO p_rooms_requests (room_id, who, purpose, start_at, end_at, created_at) VALUES (?, ?, 'Rehearsal', ?, ?, ?)", room.id, who, at(from), at(from + 2), at(0));
	await call('approveRoomBooking', { id: await asks(72, 'Drama club') });
	await call('denyRoomBooking', { id: await asks(73, 'Chess club') });
	k.next();
	await call('addScheduledShift', { body: { staff_id: k.staff, place: 'counter', weekday: 2, start_minute: 540, end_minute: 780 } });
	await call('publishSchedule');
	const shift = await first('listScheduledShifts');
	await call('removeScheduledShift', { id: shift });
	const shut = await call('addClosure', { body: { date: k.closed, name: 'Stocktake' } });
	await call('listClosures');
	await call('removeClosure', { id: shut.id });
	await call('backInAMoment', { body: { minutes: 15 } });
	// Vehicles: a van, a trip on it, its papers, and a day in the shop.
	k.next();
	const crew = await call('makePackage', { body: { name: 'Three-camera live' } });
	await call('setPackageGear', { id: crew.id, body: { model_id: k.model, qty: 1 } });
	const sprinter = await call('addVehicle', {
		body: { name: 'Sprinter', plate: 'ABC 123', seats: 3, payload: 3200, distance: 41200, service_every: 5000, rate_cents: 7250, notes: 'The keys hang by the door.' }
	});
	await call('addVehicle', { title: 'A kit that is here already', body: { kit_id: k.kit } });
	await call('listVehicles');
	await call('getVehicle', { id: sprinter.id });
	await call('updateVehicle', { id: sprinter.id, body: { seats: 2 } });
	await call('offerLoadout', { id: sprinter.id, body: { package_id: crew.id } });
	await call('stopLoadout', { id: sprinter.id, body: { package_id: crew.id } });
	const driving = await call('createBooking', { body: { borrower_id: k.borrower, pickup_at: at(900), return_at: at(924), lines: [{ kit_model_id: sprinter.kit_model_id, qty: 1 }] } });
	const drove = await call('saveVehicleTrip', { body: { vehicle_id: sprinter.id, booking_id: driving.id, driver_id: k.staff, distance_out: 41200 } });
	await call('listVehicleTrips', { query: `booking_id=${driving.id}` });
	await call('getVehicleTrip', { id: drove.id });
	await call('addVehiclePaper', { id: sprinter.id, body: { kind: 'insurance', good_through: day(2000), warn_days: 30 } });
	await call('listVehiclePapers', { query: `vehicle_id=${sprinter.id}` });
	await call('removeVehiclePaper', { id: await first('listVehiclePapers') });
	await call('addVehicleCost', { id: sprinter.id, body: { kind: 'service', day: day(0), distance: 41200, cost_cents: 38000, note: 'Oil and brakes.' } });
	await call('listVehicleCosts', { query: `vehicle_id=${sprinter.id}` });
	await call('removeVehicleCost', { id: await first('listVehicleCosts') });
	await call('blockVehicle', { id: sprinter.id, body: { start: at(1000), end: at(1010), why: 'New tires' } });
	await call('listVehicleBlocks', { query: `vehicle_id=${sprinter.id}` });
	await call('unblockVehicle', { id: await first('listVehicleBlocks') });
	await call('removeVehicle', { id: sprinter.id });
	// Crew on a booking: a freelancer is asked, somebody on staff is put on, and the booking moves.
	k.next();
	const lee = await call('addCrewMember', { body: { name: 'Lee Moss', kind: 'freelancer', email: 'lee@example.net', phone: '555-0134', does: 'Grip, Driver' } });
	const own = await call('addCrewStaff', { body: { staff_id: k.staff, does: 'Gaffer' } });
	await call('listCrewMembers');
	await call('getCrewMember', { id: lee.id });
	await call('updateCrewMember', { id: lee.id, body: { notes: 'Has a van.' } });
	await call('setCrewPay', { id: lee.id, body: { cents: 42000, per: 'day' } });
	await call('listCrewPay');
	await call('addCrewAway', { id: lee.id, body: { from: day(3000), to: day(3024), note: 'On a tour' } });
	await call('listCrewAway', { query: `person_id=${lee.id}` });
	await call('removeCrewAway', { id: await first('listCrewAway') });
	const shoot = await k.book(1200, 1224);
	const grip = await call('addCrewPlaces', { body: { booking_id: shoot, count: 2, role: 'Grip', start: at(1200), end: at(1210), where: 'Pier 4', note: 'Ask for Ada at the gate.' } });
	await call('listCrewPlaces', { query: `booking_id=${shoot}` });
	await call('getCrewPlace', { id: grip.id });
	await call('updateCrewPlace', { id: grip.id, body: { note: 'Ask for Ada at the gate. Park behind the hall.' } });
	await call('setCrewCost', { id: grip.id, body: { bill_cents: 60000, bill_per: 'day' } });
	await call('getCrewCost', { id: grip.id });
	await call('listCrewCosts', { query: `booking_id=${shoot}` });
	const question = await call('askCrew', { id: grip.id, body: { person_id: lee.id } });
	await call('listCrewAsks', { query: `place_id=${grip.id}` });
	await call('stopCrewAsk', { id: question.id });
	await call('putCrewOn', { id: grip.id, body: { person_id: lee.id } });
	await call('takeCrewOff', { id: grip.id });
	await k.sql('UPDATE bookings SET pickup_at = ?, return_at = ? WHERE id = ?', at(1224), at(1248), shoot);
	await call('moveCrew', { id: shoot });
	await k.sql('UPDATE bookings SET pickup_at = ?, return_at = ? WHERE id = ?', at(1220), at(1248), shoot);
	await call('keepCrew', { id: shoot });
	const mine = await call('askCrew', { id: grip.id, title: 'Somebody on staff', body: { person_id: own.id } });
	await k.person(async () => {
		await call('acceptCrewAsk', { id: mine.id, body: { words: 'I can bring the van.' } });
		await call('leaveCrewPlace', { id: grip.id, body: { words: 'I am ill.' } });
		const again = await call('askCrew', { id: grip.id, title: 'Asked again', body: { person_id: own.id } });
		await call('declineCrewAsk', { id: again.id });
	});
	await call('removeCrewPlace', { id: grip.id });
	await call('removeCrewMember', { id: lee.id });
	await call('listProductions');
	await call('getProduction', { id: k.production });
	// Deciding is for a person whose role may: a key is nobody.
	await call('approveProduction', { id: k.production, title: 'Refused, because a key can’t decide' });
	await k.person(async () => {
		await call('sendProductionBack', { id: k.production, body: { note: 'Add the second location.' } });
		await k.sql("UPDATE p_productions_items SET status = 'submitted' WHERE id = ?", k.production);
		await call('approveProduction', { id: k.production });
	});

	// Reports: a key may read every figure. What is somebody's own is refused to it.
	await call('listReports');
	await call('getReport', { query: 'name=core.bookings&span=7&top=3' });
	await call('getReportFile', { query: 'name=core.bookings&format=csv&span=7' });
	await call('listFigures');
	await call('getFigure', { query: 'figure=core.pieces_out&span=30&by=model&top=3' });
	await call('listDashboards');
	await call('getDashboard', { query: 'board=overview&span=7' });
	await call('listDashboardWidgets');
	const goal = await call('setGoal', { body: { figure: 'core.picked_up', every: 'month', target: 40 } });
	await call('listGoals');
	await call('deleteGoal', { id: goal.id });
	await call('addDashboard', { body: { name: 'Mornings' }, title: 'Refused, because a dashboard belongs to a person' });
	await k.person(async () => {
		await call('starReport', { body: { name: 'core.bookings', on: true } });
		const id = Number(((await call('addDashboard', { body: { name: 'Mornings', from: 'overview' } })) as unknown as { board: string }).board);
		await call('changeDashboard', { id, body: { span: '7', shared: true } });
		const w = (await call('arrangeDashboard', { id, body: { do: 'add', key: 'number.core--overdue', size: 'quarter' } })) as unknown as { widgets: unknown[] };
		if (!w.widgets.length) throw new Error('the dashboard is empty');
		await call('openDashboardFirst', { body: { board: String(id) } });
		await call('deleteDashboard', { id });
		const alert = await call('addFigureAlert', { body: { figure: 'core.overdue', how: 'above', than: 5 } });
		await call('listFigureAlerts');
		await call('pauseFigureAlert', { id: alert.id });
		await call('resumeFigureAlert', { id: alert.id });
		await call('deleteFigureAlert', { id: alert.id });
	});
	const send = await call('addReportSend', { body: { what: 'report/core.bookings', format: 'pdf', span: '7', freq: 'weekly', weekday: 1, hour: 7, to: [1] } });
	await call('listReportSends');
	await call('sendReportNow', { id: send.id });
	await call('pauseReportSend', { id: send.id });
	await call('resumeReportSend', { id: send.id });
	await call('deleteReportSend', { id: send.id });

	// Work that does itself: one that asks an administrator, then leaves a note.
	await call('listWorkflowParts');
	await call('listWorkflowTemplates');
	const draft = {
		trigger: { kind: 'hand', set: { who: 'staff' } },
		steps: [{
			id: 's1', kind: 'ask', set: { who: 'admins', title: 'Close early today?', n: '2', unit: 'hours' },
			arms: [{ key: 'yes', steps: [{ id: 's2', kind: 'op:addShiftNote', set: { text: 'We close early today, says {{s1.by}}.' } }] }, { key: 'no', steps: [] }, { key: 'late', steps: [] }]
		}]
	};
	const flow = await call('addWorkflow', { body: { name: 'Close early', about: 'Asks first, then tells the next shift.', draft } });
	await call('changeWorkflow', { id: flow.id, body: { tell: 'both' } });
	await call('listWorkflows');
	await call('publishWorkflow', { id: flow.id, body: { rev: 0 }, title: 'Refused, because a workflow acts as whoever publishes it' });
	await k.person(async () => {
		await call('tryWorkflow', { id: flow.id });
		await call('publishWorkflow', { id: flow.id, body: { rev: 0, note: 'First version' } });
	});
	const start = async () => ((await call('startWorkflow', { id: flow.id })) as { id: number }).id;
	const asked = await start();
	await k.goOn(asked);
	const waits = (await call('getWorkflowRun', { id: asked })) as unknown as { steps: Array<{ id: number }> };
	await k.person(async () => void (await call('answerWorkflowRun', { id: asked, body: { step_id: waits.steps[0].id, answer: 'yes', note: 'It is snowing.' } })));
	await call('listWorkflowRuns', { query: `workflow_id=${flow.id}` });
	const broken = async (status: string, step: string) => {
		const run = await k.start(flow.id);
		await k.goOn(run);
		await k.sql('UPDATE p_workflows_runs SET status = ? WHERE id = ?', status, run);
		await k.sql('UPDATE p_workflows_steps SET status = ? WHERE run_id = ?', step, run);
		return run;
	};
	await call('retryWorkflowRun', { id: await broken('failed', 'failed') });
	await call('settleWorkflowRun', { id: await broken('unsure', 'begun'), body: { arrived: true } });
	await call('stopWorkflowRun', { id: await broken('asked', 'asked') });
	await call('listWorkflowVersions', { id: flow.id });
	await call('takeWorkflowVersion', { id: flow.id, body: { version: 1 } });
	await k.person(() => call('newWorkflowSecret', { id: flow.id }));
	await call('pauseWorkflow', { id: flow.id });
	await call('resumeWorkflow', { id: flow.id });
	await call('getWorkflow', { id: flow.id });
	await call('archiveWorkflow', { id: flow.id });
	await call('restoreWorkflow', { id: flow.id });
	await call('archiveWorkflow', { id: flow.id, title: 'And away for good' });
	await call('deleteWorkflow', { id: flow.id });
}
