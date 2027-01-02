// Everything the program can be asked to do, one row each (opencinecheck.com/docs/developers/api). The API's dispatcher matches requests against it, the handlers are a record keyed
// by its `op` (so a route without a handler doesn't compile), and the OpenAPI document is written from it: the three
// can't drift apart. Plugins add rows of their own (`apiRoutes`), which come after these. Pure.
import type { ApiParts, ApiRoute } from '../plugin-api.ts';
import { listOf, nullable, PAGE, S, shape, UPDATED } from '../api-kit.ts';
import type { Scope } from './scopes.ts';
import { LABEL_ROUTES, LABEL_SCHEMAS } from './label-routes.ts';
import { NOTE_MAX } from '../sheets.ts';
import { KINDS } from '../activity.ts';

/** A row of the table: the core's own, or (with `plugin`) one a plugin added. */
export type Route = Omit<ApiRoute, 'run'> & { plugin?: string };
type Own = Route & { scope: Scope | 'any' | null };

/** How an item or a kit stands. */
export const ITEM_STATUSES = ['in_service', 'maintenance', 'retired', 'lost'] as const;
/** How a booking stands. */
export const BOOKING_STATUSES = ['draft', 'reserved', 'out', 'returned', 'cancelled'] as const;
/** Where an item is now. */
export const WHERE = ['out', 'overdue', 'in'] as const;

/** The lists a booking has. */
export const LISTS = ['pull', 'out', 'due', 'booked'] as const;
/** The kinds of tag a piece can carry beside its label. */
export const TAG_KINDS = ['nfc', 'rfid'] as const;
/** The records `GET /deleted` tells of. */
export const DELETED_KINDS = ['model', 'kit_model', 'kit', 'item', 'borrower', 'booking'] as const;
/** The kinds of thing `GET /activity` can be narrowed to. */
export const ACTIVITY_KINDS = KINDS.map((k) => k.key);
/** What became of a picture asked for by its link. */
export const LINK_STATES = ['waiting', 'done', 'failed'] as const;
/** What became of an email. */
export const EMAIL_STATUSES = ['sent', 'waiting', 'failed', 'unsure', 'stopped'] as const;
/** The reasons a return may be dated back (src/lib/earlier.ts, a test holds the two together). */
export const EARLIER_WHY = ['app_down', 'drop_off', 'busy', 'missed'] as const;

const WITH = { name: 'with', type: 'integer', required: true, description: 'The one that would go.' } as const;
/** Every address of the core: what it is for, what it takes and answers, and who may use it. */
export const ROUTES = [
	{
		op: 'about', method: 'GET', path: '/', scope: null, summary: 'What this address is',
		description: 'The program’s name, time zone and words, whether people can sign in from an app, and where the OpenAPI document is. The first thing an app asks when someone gives it an address.',
		ok: { status: 200, schema: 'About' }
	},
	{ op: 'openapi', method: 'GET', path: '/openapi.json', scope: null, summary: 'This document', ok: { status: 200, schema: 'OpenApi' } },
	{
		op: 'connect', method: 'POST', path: '/connect', scope: null, summary: 'Sign a person in from an app',
		description: 'Exchange the code someone made under “Connect a phone” for a token of the app’s own, once. Send the token as a key is sent. Everything it does is done as that person, with what their role allows. It ends when it isn’t used for 90 days, or when they or an administrator sign it out.',
		body: 'Connect', ok: { status: 201, schema: 'Connected' }
	},
	{
		op: 'signOut', refuses: [409], method: 'POST', path: '/sign-out', scope: 'any', summary: 'Sign this app out',
		description: 'For an app’s token: it stops working at once. An API key is turned off by an administrator instead.', undoes: true,
		tool: false, ok: { status: 200, schema: 'SignedOut' }
	},
	{
		op: 'getMe', method: 'GET', path: '/me', scope: 'any', summary: 'Who is calling, and the program it is for',
		description: 'The key’s name and scopes, or the person signed in from an app and what their role allows; the program’s name, time zone and words; and the time now.',
		ok: { status: 200, schema: 'Me' }
	},
	{
		op: 'getHome', refuses: [409], method: 'GET', path: '/home', scope: 'any', tool: false, summary: 'Your Home',
		description: 'For a person signed in from an app: the widgets on their own Home, in order, with what each shows now, and their shortcuts.',
		ok: { status: 200, schema: 'Home' }
	},
	{
		op: 'listHomeWidgets', refuses: [409], method: 'GET', path: '/home/widgets', scope: 'any', tool: false,
		summary: 'What you may put on your Home',
		description: 'The widgets, and the pages that can be a shortcut: only those the person’s role may open.',
		ok: { status: 200, schema: 'HomeOffers' }
	},
	{
		op: 'getHomeWidget', refuses: [409], method: 'GET', path: '/home/widget', scope: 'any', tool: false,
		summary: 'What one widget shows now', description: 'On their Home or not, so an app can show one on a phone’s own home screen.',
		query: [
			{ name: 'key', type: 'string', required: true, description: 'The widget’s key, like `core.pickups`.' },
			{ name: 'choice', type: 'string', description: 'One of its choices. Left out: the first.' },
			{ name: 'size', type: 'string', values: ['sixth', 'quarter', 'third', 'half', 'full'], description: 'A wider one lists more rows.' }
		],
		ok: { status: 200, schema: 'HomeWidgetNow' }
	},
	{
		op: 'arrangeHome', method: 'PATCH', path: '/home', scope: 'any', writes: true, undoes: true, tool: false, summary: 'Arrange your Home',
		description: 'One step at a time, the steps Home’s own Edit has. It answers the Home as it is afterwards.', body: 'HomeStep',
		ok: { status: 200, schema: 'Home' }
	},
	{
		op: 'lookup', method: 'GET', path: '/lookup', scope: 'catalog:read', summary: 'What a scanned code is',
		description: 'An item by its label or one of its other codes, a kit, or counted stock. It changes nothing: checking out and in are their own addresses.',
		query: [{ name: 'code', type: 'string', required: true, description: 'The code as it was scanned or typed.' }],
		ok: { status: 200, schema: 'Found' }
	},
	{
		op: 'listModels', method: 'GET', path: '/models', scope: 'catalog:read', summary: 'List models',
		query: [
			...PAGE, { name: 'q', type: 'string', description: 'Only models whose name has these letters.' },
			{ name: 'category_id', type: 'integer', description: 'Only models in this category.' },
			{ name: 'tracking', type: 'string', values: ['serial', 'bulk'], description: 'serial: with a label on each piece. bulk: counted.' }
		],
		ok: { status: 200, schema: 'Model', list: true }
	},
	{
		op: 'addModel', method: 'POST', path: '/models', scope: 'catalog:write', writes: true, summary: 'Add a model',
		description: 'With `count` items of it, each with a label code of its own to print; or that many on hand, when `tracking` is `bulk`: counted, without labels of their own. A new category name makes a new category.',
		body: 'NewModel', ok: { status: 201, schema: 'Model' }
	},
	{
		op: 'updateModel', method: 'PATCH', path: '/models/{id}', scope: 'catalog:write', writes: true, undoes: true, summary: 'Change a model',
		description: 'Only the fields sent change.', body: 'ModelChange', ok: { status: 200, schema: 'Model' }
	},
	{
		op: 'addItems', method: 'POST', path: '/models/{id}/new-items', scope: 'catalog:write', writes: true, summary: 'Add items to a model',
		description: 'How many, or a serial number for each. Their labels go on the print list, unless they have blank ones on already (`codes`).',
		idOf: 'The model.', body: 'NewItems',
		ok: { status: 201, schema: 'ItemsAdded' }
	},
	{
		op: 'setStock', method: 'POST', path: '/models/{id}/stock', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Set how many are on hand',
		description: 'For counted stock, or one option of it. Never less than are out, or than a booking ahead needs.', idOf: 'The model.',
		body: 'StockCount', ok: { status: 200, schema: 'Model' }
	},
	{ op: 'getModel', method: 'GET', path: '/models/{id}', scope: 'catalog:read', summary: 'One model', ok: { status: 200, schema: 'Model' } },
	{
		op: 'previewModelCombine', method: 'GET', path: '/models/{id}/combine', scope: 'catalog:read',
		summary: 'What combining another model into this one would move',
		description: 'Nothing is changed. `problem` says why the two can’t be one, or is null.', idOf: 'The model that stays.', query: [WITH],
		ok: { status: 200, schema: 'CombinePreview' }
	},
	{
		op: 'combineModels', method: 'POST', path: '/models/{id}/combine', scope: 'catalog:write', permission: 'settings', writes: true,
		undoes: true, summary: 'Make another model part of this one',
		description: 'For a model that is in the catalog twice. Everything of the other one (its items or its count, bookings past and coming, options, pictures, prices, what plugins keep) becomes this one’s, and the other is deleted; what this one says of itself wins. It can’t be undone.',
		idOf: 'The model that stays.', body: 'Combine', ok: { status: 200, schema: 'Combined' }
	},
	{
		op: 'getModelDetails', method: 'GET', path: '/models/{id}/details', scope: 'details:read',
		summary: 'A model’s value, purchase and other details',
		description: 'The program’s own fields and each installed plugin’s, with their labels, as the model’s page shows them.',
		idOf: 'The model.', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'listModelPictures', method: 'GET', path: '/models/{id}/pictures', scope: 'catalog:read', summary: 'A model’s pictures',
		description: 'All of them, the main one first.', idOf: 'The model.', ok: { status: 200, schema: 'Pictures' }
	},
	{
		op: 'addModelPicture', method: 'POST', path: '/models/{id}/pictures', scope: 'catalog:write', writes: true, tool: false,
		summary: 'Add a picture to a model',
		description: 'By the rules of its page: a JPEG, PNG or WebP up to 3 MB, at most 8 of them, with words that say what it shows. The first one is the main picture. What a camera hides in a photo (the place, the phone) is taken out.',
		idOf: 'The model.', body: 'NewPicture', ok: { status: 201, schema: 'Pictures' }
	},
	{
		op: 'setMainModelPicture', method: 'PATCH', path: '/models/{id}/pictures', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Choose a model’s main picture', idOf: 'The model.', body: 'MainPicture', ok: { status: 200, schema: 'Pictures' }
	},
	{
		op: 'removeModelPicture', method: 'DELETE', path: '/models/{id}/pictures', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Take a picture off a model', idOf: 'The model.',
		query: [{ name: 'picture', type: 'integer', required: true, description: 'The picture’s id.' }], ok: { status: 200, schema: 'Pictures' }
	},
	{
		op: 'getPictureSites', method: 'GET', path: '/picture-sites', scope: 'catalog:read', summary: 'The sites pictures may come from',
		description: 'A picture given by its link is fetched only from these. `example.com` covers every address under it. Empty means none is fetched.',
		ok: { status: 200, schema: 'PictureSites' }
	},
	{
		op: 'setPictureSites', method: 'PATCH', path: '/picture-sites', scope: 'pictures:sites', writes: true, undoes: true,
		summary: 'Set the sites pictures may come from',
		description: 'The whole list, up to 200: what isn’t in it is taken off. Links that waited for a site now on it are fetched. Pictures already here stay.',
		body: 'PictureSites', ok: { status: 200, schema: 'PictureSites' }
	},
	{
		op: 'listPictureLinks', method: 'GET', path: '/picture-links', scope: 'catalog:read', summary: 'Pictures asked for by their links',
		description: 'Newest first, and what became of each. One that is `waiting` with `site_allowed` false waits until its site is allowed.',
		query: [
			{ name: 'state', type: 'string', values: LINK_STATES, description: 'Only these.' },
			{ name: 'limit', type: 'integer', description: 'How many, 1 to 200. 50 when left out.' },
			{ name: 'before', type: 'integer', description: 'Only older than this id, for the next page.' }
		],
		ok: { status: 200, schema: 'PictureLinks' }
	},
	{
		op: 'addPictureLink', method: 'POST', path: '/picture-links', scope: 'catalog:write', writes: true, summary: 'Ask for a picture by its link',
		description: 'Of a model or a kit model. It is fetched in the background, by the rules of the model’s page, once its site is allowed: ask `/picture-links` how it went. `link` is null when it has that one already.',
		body: 'NewPictureLink', ok: { status: 201, schema: 'NewLink' }
	},
	{
		op: 'retryPictureLink', method: 'POST', path: '/picture-links/{id}/retry', scope: 'catalog:write', permission: 'settings', writes: true,
		summary: 'Try a link that failed again', idOf: 'The link.', ok: { status: 200, schema: 'NewLink' }
	},
	{
		op: 'forgetPictureLink', method: 'DELETE', path: '/picture-links/{id}', scope: 'catalog:write', permission: 'settings', writes: true, undoes: true,
		summary: 'Give up on a link', description: 'One that waits or failed. A picture that came by a link is taken off its model instead.', idOf: 'The link.',
		ok: { status: 200, schema: 'NewLink' }
	},
	{ op: 'listCategories', method: 'GET', path: '/categories', scope: 'catalog:read', summary: 'List categories', query: [PAGE[0], PAGE[1]], ok: { status: 200, schema: 'Category', list: true } },
	{ op: 'listLocations', method: 'GET', path: '/locations', scope: 'catalog:read', summary: 'List locations', query: [PAGE[0], PAGE[1]], ok: { status: 200, schema: 'Location', list: true } },
	{
		op: 'updateLocation', method: 'PATCH', path: '/locations/{id}', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Move a location in the walking order',
		description: 'Puts it at `place` (1 is the first one walked to); the ones after it move along. Pull lists say places in this order.',
		body: 'LocationChange', ok: { status: 200, schema: 'Location' }
	},
	{ op: 'listItems', method: 'GET', path: '/items', scope: 'catalog:read', summary: 'List items', description: 'Where each item is: out (with the booking it is on and when it is due) or in, and its location.',
		query: [
			...PAGE,
			{ name: 'q', type: 'string', description: 'Only items whose label code, other code, serial number or model name has these letters.' },
			{ name: 'model_id', type: 'integer', description: 'Only items of this model.' },
			{ name: 'category_id', type: 'integer', description: 'Only items whose model is in this category.' },
			{ name: 'location_id', type: 'integer', description: 'Only items kept at this location.' },
			{ name: 'kit', type: 'string', values: ['in', 'loose'], description: 'in: only items that are part of a kit. loose: only those that aren’t.' },
			{ name: 'status', type: 'string', values: ITEM_STATUSES, description: 'in_service, maintenance, retired or lost.' },
			{ name: 'where', type: 'string', values: WHERE, description: 'out, overdue (out past its return time) or in.' }
		], ok: { status: 200, schema: 'Item', list: true } },
	{ op: 'getItem', method: 'GET', path: '/items/{id}', scope: 'catalog:read', summary: 'One item', ok: { status: 200, schema: 'Item' } },
	{
		op: 'setModelDetail', method: 'PATCH', path: '/models/{id}/details', scope: 'details:write', writes: true, undoes: true, summary: 'Set a detail of a model',
		description: 'One of your own fields, or an installed plugin’s. What its page would refuse is refused here.', idOf: 'The model.', body: 'SetDetail', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'setItemDetail', method: 'PATCH', path: '/items/{id}/details', scope: 'details:write', writes: true, undoes: true, summary: 'Set a detail of an item',
		description: 'One of your own fields, or an installed plugin’s. What its page would refuse is refused here.', idOf: 'The item.', body: 'SetDetail', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'getKitModelDetails', method: 'GET', path: '/kit-models/{id}/details', scope: 'details:read', summary: 'A kit model’s other details',
		description: 'Your own fields and each installed plugin’s, with their labels, as the kit model’s page shows them.', idOf: 'The kit model.', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'setKitModelDetail', method: 'PATCH', path: '/kit-models/{id}/details', scope: 'details:write', writes: true, undoes: true, summary: 'Set a detail of a kit model',
		description: 'One of your own fields, or an installed plugin’s. What its page would refuse is refused here.', idOf: 'The kit model.', body: 'SetDetail', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'getBorrowerDetails', method: 'GET', path: '/borrowers/{id}/details', scope: 'borrowers:read', summary: 'A borrower’s other details',
		description: 'Your own fields and each installed plugin’s, with their labels, as the borrower’s page shows them.', idOf: 'The borrower.', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'setBorrowerDetail', method: 'PATCH', path: '/borrowers/{id}/details', scope: 'borrowers:write', writes: true, undoes: true, summary: 'Set a detail of a borrower',
		description: 'One of your own fields, or an installed plugin’s. What its page would refuse is refused here.', idOf: 'The borrower.', body: 'SetDetail', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'listDetailFields', method: 'GET', path: '/detail-fields', scope: 'any', summary: 'The details that can be kept on a record',
		description: 'Your own fields and each installed plugin’s: what they are called and what they take.',
		query: [{ name: 'on', type: 'string', values: ['model', 'kit_model', 'item', 'borrower'], description: 'Only those of this kind of record.' }], ok: { status: 200, schema: 'DetailFieldList' }
	},
	{
		op: 'getSheet', method: 'GET', path: '/sheets', scope: 'sheets:read', summary: 'A spreadsheet of everything',
		description: 'As the Spreadsheets page exports it. Borrowers and bookings need `sheets:people` as well.',
		query: [
			{ name: 'sheet', type: 'string', values: ['categories', 'models', 'kit_models', 'kits', 'items', 'borrowers', 'bookings'], required: true, description: 'Which one.' },
			{ name: 'file', type: 'string', values: ['csv', 'xlsx'], description: 'csv, which can be changed and brought back in, or xlsx for Excel. Left out: xlsx.' }
		], ok: { status: 200, schema: 'Paper' }
	},
	{
		op: 'getItemDetails', method: 'GET', path: '/items/{id}/details', scope: 'details:read',
		summary: 'An item’s value, purchase and other details',
		description: 'The program’s own fields and each installed plugin’s, with their labels, as the item’s page shows them.',
		idOf: 'The item.', ok: { status: 200, schema: 'Details' }
	},
	{
		op: 'updateItem', method: 'PATCH', path: '/items/{id}', scope: 'catalog:write', writes: true, undoes: true, summary: 'Change an item',
		description: 'Only the fields sent change. An item that is out, or that a booking needs, can’t be taken out of service.',
		body: 'ItemChange', ok: { status: 200, schema: 'Item' }
	},
	{
		op: 'shortWithoutItem', method: 'GET', path: '/items/{id}/short-without', scope: 'catalog:read', summary: 'Which bookings would be short without an item',
		description: 'Before one is sold, lent for good or sent away. Nothing changes.', idOf: 'The item.', ok: { status: 200, schema: 'ShortWithout' }
	},
	{
		op: 'duplicateItem', method: 'POST', path: '/items/{id}/duplicate', scope: 'catalog:write', writes: true, summary: 'Add more items like one',
		description: 'The same model, option and location, each with a label code of its own to print. Serial numbers and notes aren’t copied.', idOf: 'The item they are like.', body: 'Duplicate',
		ok: { status: 201, schema: 'ItemsAdded' }
	},
	{
		op: 'deleteItem', method: 'DELETE', path: '/items/{id}', scope: 'catalog:remove', writes: true, undoes: true, summary: 'Delete an item that never went out',
		description: 'One that was out before stays for the history: set its status to retired instead.', idOf: 'The item.', ok: { status: 200, schema: 'Gone' }
	},
	{
		op: 'deleteModel', method: 'DELETE', path: '/models/{id}', scope: 'catalog:remove', writes: true, undoes: true, summary: 'Delete a model that was never booked',
		description: 'It has no items left either.', idOf: 'The model.', ok: { status: 200, schema: 'Gone' }
	},
	{
		op: 'deleteBorrower', method: 'DELETE', path: '/borrowers/{id}', scope: 'borrowers:remove', writes: true, undoes: true, summary: 'Delete a borrower with no history',
		description: 'Put in by mistake, say. Somebody with bookings or signed papers stays: `/remove-details` takes their details away.', idOf: 'The borrower.', ok: { status: 200, schema: 'Gone' }
	},
	{
		op: 'replaceItem', method: 'POST', path: '/items/{id}/replace', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Put a new item in an old one’s place',
		description: 'The new one gets the old one’s model, option, location and kit, and a label code of its own to print. The old one is retired or lost and keeps its history. One that is out can’t be replaced.',
		idOf: 'The item that goes.', body: 'Replace', ok: { status: 201, schema: 'Item' }
	},
	{
		op: 'moveItems', method: 'POST', path: '/models/{id}/items', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Move items to this model',
		description: 'For items that were put in under the wrong model. All of them move or none does. Codes, history and kit stay; an option comes along when this model has one of the same name.',
		idOf: 'The model they really are.', body: 'MoveItems', ok: { status: 200, schema: 'MovedItems' }
	},
	{
		op: 'addItemCode', method: 'POST', path: '/items/{id}/codes', scope: 'catalog:write', writes: true,
		summary: 'Add a code or a tag to an item',
		description: 'It then scans as this item: a maker’s barcode, or with `kind` the number in an NFC or RFID tag, matched however a reader writes it. A code is one thing’s only: one that is taken is a 409 that says whose. One it has already changes nothing.',
		idOf: 'The item.', body: 'NewCode', ok: { status: 200, schema: 'Item' }
	},
	{
		op: 'removeItemCode', method: 'DELETE', path: '/items/{id}/codes', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Take a code or a tag off an item', idOf: 'The item.',
		query: [{ name: 'code', type: 'string', required: true, description: 'The code to take off, as `other_codes` shows it.' }],
		ok: { status: 200, schema: 'Item' }
	},
	{
		op: 'listKits', method: 'GET', path: '/kits', scope: 'catalog:read', summary: 'List kits',
		query: [...PAGE, { name: 'q', type: 'string', description: 'Only kits whose name or label code has these letters.' }],
		ok: { status: 200, schema: 'Kit', list: true }
	},
	{
		op: 'addKit', method: 'POST', path: '/kits', scope: 'catalog:write', writes: true, summary: 'Make a kit',
		description: 'Empty: put items in it with `/kits/{id}/items`. Its label goes on the print list.', body: 'NewKit',
		ok: { status: 201, schema: 'KitWithItems' }
	},
	{
		op: 'updateKit', method: 'PATCH', path: '/kits/{id}', scope: 'catalog:write', writes: true, undoes: true, summary: 'Change a kit',
		description: 'Its name, its status or where it is kept. A kit that is out, or that a booking needs, can’t be taken out of service.', body: 'KitChange',
		ok: { status: 200, schema: 'KitWithItems' }
	},
	{ op: 'getKit', method: 'GET', path: '/kits/{id}', scope: 'catalog:read', summary: 'One kit, with its items', ok: { status: 200, schema: 'KitWithItems' } },
	{
		op: 'addKitCode', method: 'POST', path: '/kits/{id}/codes', scope: 'catalog:write', writes: true,
		summary: 'Add a code or a tag to a kit',
		description: 'It then scans as this kit: a maker’s barcode, or with `kind` the number in an NFC or RFID tag, matched however a reader writes it. A code is one thing’s only: one that is taken is a 409 that says whose. One it has already changes nothing.',
		idOf: 'The kit.', body: 'NewCode', ok: { status: 200, schema: 'KitWithItems' }
	},
	{
		op: 'removeKitCode', method: 'DELETE', path: '/kits/{id}/codes', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Take a code or a tag off a kit', idOf: 'The kit.',
		query: [{ name: 'code', type: 'string', required: true, description: 'The code to take off, as `other_codes` shows it.' }],
		ok: { status: 200, schema: 'KitWithItems' }
	},
	{
		op: 'putInKit', method: 'POST', path: '/kits/{id}/items', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Put an item in a kit',
		description: 'One that is in another kit is a 409 that names it, unless `move` says to take it out of there first.', idOf: 'The kit.',
		body: 'KitItem', ok: { status: 200, schema: 'KitWithItems' }
	},
	{
		op: 'takeOutOfKit', method: 'DELETE', path: '/kits/{id}/items', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Take an item out of a kit', description: 'It is a loose item again.', idOf: 'The kit.',
		query: [{ name: 'item_id', type: 'integer', required: true, description: 'The item to take out.' }],
		ok: { status: 200, schema: 'KitWithItems' }
	},
	{
		op: 'breakUpKit', method: 'POST', path: '/kits/{id}/break-up', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Break up a kit',
		description: 'Its pieces are loose items again and the kit is retired. Refused while it is out or set aside, and while bookings ahead need it.',
		idOf: 'The kit.', ok: { status: 200, schema: 'KitWithItems' }
	},
	{
		op: 'listLabelQueue', method: 'GET', path: '/label-queue', scope: 'catalog:read', permission: 'labels',
		summary: 'Labels still to be printed',
		description: 'The print list: new gear whose code the program made, and labels to print again. At most 1,000, kits first. For a program that drives a label printer.',
		ok: { status: 200, schema: 'LabelQueue' }
	},
	{
		op: 'queueLabels', method: 'POST', path: '/label-queue', scope: 'catalog:write', permission: 'labels', writes: true,
		summary: 'Put labels on the print list',
		description: 'One waiting already stays as it is. Retired and lost gear is left out. `added` says how many weren’t waiting.',
		body: 'QueueLabels', ok: { status: 200, schema: 'LabelsAdded' }
	},
	{
		op: 'makeBlankLabels', method: 'POST', path: '/label-queue/blank', scope: 'catalog:write', permission: 'labels', writes: true,
		summary: 'Make codes for blank labels',
		description: 'Labels printed before the gear is in the list. Nothing else is given these codes. Send them with the gear when you add it.',
		body: 'BlankLabelCount', ok: { status: 201, schema: 'BlankLabels' }
	},
	{
		op: 'dropLabel', method: 'DELETE', path: '/label-queue', scope: 'catalog:write', permission: 'labels', writes: true, undoes: true,
		summary: 'Take a label off the print list', description: 'Without printing it. One that isn’t waiting changes nothing.',
		query: [{ name: 'item_id', type: 'integer', description: 'The item. Send this or `kit_id`.' }, { name: 'kit_id', type: 'integer', description: 'The kit.' }],
		ok: { status: 200, schema: 'LabelsRemoved' }
	},
	{
		op: 'labelsPrinted', method: 'POST', path: '/label-queue/printed', scope: 'catalog:write', permission: 'labels', writes: true,
		undoes: true, summary: 'Say that labels were printed',
		description: 'For a printer that isn’t this program’s: these come off the print list. A code that isn’t waiting changes nothing.',
		body: 'PrintedLabels', ok: { status: 200, schema: 'LabelsPrinted' }
	},
	...LABEL_ROUTES,
	{ op: 'listKitModels', method: 'GET', path: '/kit-models', scope: 'catalog:read', summary: 'List kit models', query: PAGE, ok: { status: 200, schema: 'KitModel', list: true } },
	{
		op: 'previewKitModelCombine', method: 'GET', path: '/kit-models/{id}/combine', scope: 'catalog:read',
		summary: 'What combining another kit model into this one would move', description: 'Nothing is changed.',
		idOf: 'The kit model that stays.', query: [WITH], ok: { status: 200, schema: 'CombinePreview' }
	},
	{
		op: 'combineKitModels', method: 'POST', path: '/kit-models/{id}/combine', scope: 'catalog:write', permission: 'settings', writes: true,
		undoes: true, summary: 'Make another kit model part of this one',
		description: 'As for models: every kit of the other kind becomes one of this kind. What a kit should hold is this one’s list, or the other’s when this one has none. It can’t be undone.',
		idOf: 'The kit model that stays.', body: 'Combine', ok: { status: 200, schema: 'Combined' }
	},
	{
		op: 'getKitContents', method: 'GET', path: '/kit-models/{id}/contents', scope: 'catalog:read',
		summary: 'What a kit of this kind should hold',
		description: 'The list each kit is compared with, and `usual`: what most of its kits hold now. An empty list means nobody has said, and nothing is compared.',
		idOf: 'The kit model.', ok: { status: 200, schema: 'KitContents' }
	},
	{
		op: 'setKitContents', method: 'POST', path: '/kit-models/{id}/contents', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Say what a kit of this kind should hold',
		description: 'The whole list, in place of the one before; an empty one stops the comparing. It moves no gear. Counted stock can’t be in a kit.',
		idOf: 'The kit model.', body: 'NewKitContents', ok: { status: 200, schema: 'KitContents' }
	},
	{
		op: 'listKitModelPictures', method: 'GET', path: '/kit-models/{id}/pictures', scope: 'catalog:read', summary: 'A kit model’s pictures',
		description: 'All of them, the main one first.', idOf: 'The kit model.', ok: { status: 200, schema: 'Pictures' }
	},
	{
		op: 'addKitModelPicture', method: 'POST', path: '/kit-models/{id}/pictures', scope: 'catalog:write', writes: true, tool: false,
		summary: 'Add a picture to a kit model',
		description: 'By the rules of its page: a JPEG, PNG or WebP up to 3 MB, at most 8 of them, with words that say what it shows. The first one is the main picture. What a camera hides in a photo (the place, the phone) is taken out.',
		idOf: 'The kit model.', body: 'NewPicture', ok: { status: 201, schema: 'Pictures' }
	},
	{
		op: 'setMainKitModelPicture', method: 'PATCH', path: '/kit-models/{id}/pictures', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Choose a kit model’s main picture', idOf: 'The kit model.', body: 'MainPicture', ok: { status: 200, schema: 'Pictures' }
	},
	{
		op: 'removeKitModelPicture', method: 'DELETE', path: '/kit-models/{id}/pictures', scope: 'catalog:write', writes: true, undoes: true,
		summary: 'Take a picture off a kit model', idOf: 'The kit model.',
		query: [{ name: 'picture', type: 'integer', required: true, description: 'The picture’s id.' }], ok: { status: 200, schema: 'Pictures' }
	},
	{
		op: 'availabilityByDay', method: 'GET', path: '/availability/days', scope: 'catalog:read', summary: 'How many are free, day by day',
		description: 'For a calendar: the fewest free at any time of each day, counted like `/availability`. Days are the program’s own (its time zone); today counts from now on. Give a model or a kit model.',
		query: [
			{ name: 'model_id', type: 'integer', description: 'A model (or give kit_model_id).' },
			{ name: 'kit_model_id', type: 'integer', description: 'A kit model (or give model_id).' },
			{ name: 'option_id', type: 'integer', description: 'One option of the model; left out for any option.' },
			{ name: 'from', type: 'string', format: 'date', description: 'The first day, YYYY-MM-DD, today or later. Left out: today.' },
			{ name: 'days', type: 'integer', description: 'How many days, 1 to 62. Left out: 14.' }
		],
		ok: { status: 200, schema: 'AvailabilityByDay' }
	},
	{
		op: 'availability', method: 'GET', path: '/availability', scope: 'catalog:read', summary: 'How many are free for given times',
		description: 'Counted the way a booking is checked: in-service stock, less live bookings and overdue gear, lowered by every installed plugin’s rules. Give a model or a kit model.',
		query: [
			{ name: 'model_id', type: 'integer', description: 'A model (or give kit_model_id).' },
			{ name: 'kit_model_id', type: 'integer', description: 'A kit model (or give model_id).' },
			{ name: 'option_id', type: 'integer', description: 'One option of the model; left out for any option.' },
			{ name: 'from', type: 'string', format: 'date-time', required: true, description: 'Start, ISO 8601 with a time zone (2026-12-10T09:00:00Z).' },
			{ name: 'to', type: 'string', format: 'date-time', required: true, description: 'End, after `from`.' }
		],
		ok: { status: 200, schema: 'Availability' }
	},
	{
		op: 'getToday', method: 'GET', path: '/today', scope: 'bookings:read', summary: 'A day at the counter',
		description: 'Who picks up, what comes back and what is late, each with its gear in words: what Home shows. At most 200 of each.',
		query: [{ name: 'date', type: 'string', format: 'date', description: 'Another day, like 2026-12-10, in the program’s time zone. Today when left out.' }],
		ok: { status: 200, schema: 'Day' }
	},
	{ op: 'listBookings', method: 'GET', path: '/bookings', scope: 'bookings:read', summary: 'List bookings',
		query: [
			...PAGE,
			{ name: 'status', type: 'string', values: BOOKING_STATUSES, description: 'draft, reserved, out, returned or cancelled.' },
			{ name: 'borrower_id', type: 'integer', description: 'Only this borrower’s.' },
			{ name: 'q', type: 'string', description: 'Words to find: the person, a number like #12, gear on it or a label’s code. Every word has to match. Looking by person needs `borrowers:read`.' },
			{ name: 'overdue', type: 'string', values: ['yes'], description: 'yes: only those out past their return time.' },
			{ name: 'model_id', type: 'integer', description: 'Only those with this model on them.' },
			{ name: 'kit_model_id', type: 'integer', description: 'Only those with this kind of kit on them.' },
			{ name: 'item_id', type: 'integer', description: 'Only those this item went out on, by itself or in its kit.' },
			{ name: 'category_id', type: 'integer', description: 'Only those with gear of this category on them.' },
			{ name: 'group', type: 'string', description: 'Only people of this class, group or company, written as on their record. Needs `borrowers:read`.' },
			{ name: 'pickup_from', type: 'string', format: 'date-time', description: 'Picked up at or after this time.' },
			{ name: 'pickup_to', type: 'string', format: 'date-time', description: 'Picked up before this time.' },
			{ name: 'return_from', type: 'string', format: 'date-time', description: 'Due back at or after this time.' },
			{ name: 'return_to', type: 'string', format: 'date-time', description: 'Due back before this time.' }
		], ok: { status: 200, schema: 'Booking', list: true } },
	{ op: 'getBooking', method: 'GET', path: '/bookings/{id}', scope: 'bookings:read', summary: 'One booking', ok: { status: 200, schema: 'Booking' } },
	{
		op: 'listOut', method: 'GET', path: '/out', scope: 'bookings:read', summary: 'What is out now, and who has it',
		description: 'What Who has what shows: one row for each item, and one for counted stock with how many. By when it is due, what is late first. `total` counts the rows; at most 5,000 are given.',
		query: [
			{ name: 'overdue', type: 'string', values: ['yes'], description: 'yes: only what is past its return time and not left at the counter.' },
			{ name: 'booking_id', type: 'integer', description: 'Only what went out on this booking.' },
			{ name: 'borrower_id', type: 'integer', description: 'Only what this borrower has.' },
			{ name: 'category_id', type: 'integer', description: 'Only gear of this category.' },
			{ name: 'group', type: 'string', description: 'Only people of this class, group or company, written as on their record. Needs `borrowers:read`.' }
		],
		ok: { status: 200, schema: 'Out' }
	},
	{
		op: 'listShortages', method: 'GET', path: '/shortages', scope: 'bookings:read', summary: 'What reserved bookings are short of',
		description: 'Each line that can’t be filled with what there is: something is lost, in maintenance or not back yet. Looked at now, by pickup. `soon` is a pickup within a day.',
		ok: { status: 200, schema: 'Shortages' }
	},
	{
		op: 'getWaysOut', method: 'GET', path: '/bookings/{id}/short', scope: 'bookings:read', summary: 'What a booking is short of, and what would work',
		description: 'For each thing short: gear like it that is free then, and when there would be enough. Nothing short: both lists are empty.', idOf: 'The booking.',
		ok: { status: 200, schema: 'WaysOut' }
	},
	{
		op: 'getBookingGear', method: 'GET', path: '/bookings/{id}/gear', scope: 'bookings:read',
		summary: 'What went out on a booking, and what is back',
		description: 'Each labeled item with when it went out and came back, each counted line with its numbers, and the labels that wait to go out (on a signature, say).',
		idOf: 'The booking.', ok: { status: 200, schema: 'BookingGear' }
	},
	{ op: 'getBookingList', method: 'GET', path: '/bookings/{id}/list', scope: 'bookings:read', summary: 'A booking’s pull, checkout or still-out list', description: 'As the program prints it, grouped as Settings → Documents says and A to Z in each group: `pull` is what is still to hand over, with where it lives and a few codes on the shelf; `out` is every piece that went out; `due` is what is still out; `booked` is all of what is on it, by kind of gear. With `file=pdf` the PDF comes too.',
		query: [
			{ name: 'kind', type: 'string', values: LISTS, required: true, description: 'pull, out, due or booked.' },
			{ name: 'file', type: 'string', values: ['pdf'], description: 'pdf: the printed list too, as base64.' }
		], ok: { status: 200, schema: 'BookingList' } },
	{
		op: 'createBooking', method: 'POST', path: '/bookings', scope: 'bookings:write', writes: true, summary: 'Make a booking',
		description: 'Booked through the same checks as the booking page: what is free for those times and every installed plugin’s rules (opening hours, limits, holds). A refusal says why in `error.message` and books nothing.',
		body: 'NewBooking', ok: { status: 201, schema: 'Booking' }
	},
	{
		op: 'updateBooking', method: 'PATCH', path: '/bookings/{id}', scope: 'bookings:write', writes: true, undoes: true,
		summary: 'Change when a booking is due back, or its note',
		description: 'Give `return_at` (or `no_end: true`), `note` or both. The return time: for a reserved booking or one that is out, checked as the booking page checks it; when it is refused the note stays as it was. The note is for staff, and an empty one takes it off.',
		body: 'BookingChange', ok: { status: 200, schema: 'Booking' }
	},
	{
		op: 'setBookingLine', method: 'POST', path: '/bookings/{id}/lines', scope: 'bookings:write', writes: true, undoes: true,
		summary: 'Set how many of something are on a booking',
		description: 'Adds a model or kit model, changes how many, or takes it off with a `qty` of 0.', body: 'LineChange',
		ok: { status: 200, schema: 'Booking' }
	},
	{
		op: 'reopenBooking', method: 'POST', path: '/bookings/{id}/reopen', scope: 'bookings:write', writes: true,
		summary: 'Put a cancelled booking back',
		description: 'While its return time is ahead. Every rule is asked again and the gear must still be free; a pickup time that has passed becomes now.',
		ok: { status: 200, schema: 'Booking' }
	},
	{
		op: 'cancelBooking', method: 'POST', path: '/bookings/{id}/cancel', scope: 'bookings:write', writes: true, undoes: true,
		summary: 'Cancel a booking', description: 'By the core’s rules: a booking with gear out can’t be cancelled.',
		ok: { status: 200, schema: 'Booking' }
	},
	{
		op: 'checkOut', method: 'POST', path: '/bookings/{id}/check-out', scope: 'custody:write', permission: 'checkout', writes: true,
		summary: 'Check one thing out on a booking',
		description: 'By the code on its label, as the scan page does. One that waits on something (a signature, say) answers 409 with the code `held` and, in `url`, the page where a person finishes it.',
		body: 'Scan', ok: { status: 200, schema: 'Scanned' }, idOf: 'The booking it goes out on.'
	},
	{
		op: 'countOut', method: 'POST', path: '/bookings/{id}/count-out', scope: 'custody:write', permission: 'checkout', writes: true,
		summary: 'Count pieces out on a booking’s line',
		description: 'For counted stock, which has no labels to scan one by one. The line is one of the booking’s `lines`.', body: 'CountOut',
		ok: { status: 200, schema: 'Scanned' }, idOf: 'The booking they go out on.'
	},
	{
		op: 'checkIn', method: 'POST', path: '/check-in', scope: 'custody:write', permission: 'checkin', writes: true,
		summary: 'Check one thing in',
		description: 'By the code on its label, from whichever booking it is out on. A scan kept while offline can be sent later with when it came back (`came_back_at` and `why`).',
		body: 'ScanIn', ok: { status: 200, schema: 'Scanned' }
	},
	{
		op: 'setAside', method: 'POST', path: '/bookings/{id}/ready', scope: 'custody:write', permission: 'checkout', writes: true,
		undoes: true, summary: 'Get gear ready before a pickup',
		description: 'Sets one label aside for this booking, by its `code`, or a number of counted pieces of a line, by `line_id` and `qty`. Nothing goes out: `POST /bookings/{id}/hand-over` hands it all over at the pickup. Another booking can’t take the piece meanwhile. Counted pieces said again are the new number.',
		body: 'SetAside', ok: { status: 200, schema: 'Ready' }, idOf: 'The booking.'
	},
	{
		op: 'putBack', method: 'POST', path: '/bookings/{id}/put-back', scope: 'custody:write', permission: 'checkout', writes: true,
		undoes: true, summary: 'Take something off what is set aside',
		description: 'By its `waiting_id`, from `waiting` in `GET /bookings/{id}/gear`. It stays on the booking.', body: 'PutBack',
		ok: { status: 200, schema: 'Ready' }, idOf: 'The booking.'
	},
	{
		op: 'handOver', method: 'POST', path: '/bookings/{id}/hand-over', scope: 'custody:write', permission: 'checkout', writes: true,
		summary: 'Hand over everything that is ready',
		description: 'Everything set aside, and labels that waited on a signature, each checked again as if scanned now. What still waits stays on the list; what can’t go any more comes off it, with why in `refused`. Before the pickup day it answers 409 and changes nothing.',
		ok: { status: 200, schema: 'HandedOver' }, idOf: 'The booking.'
	},
	{
		op: 'countIn', method: 'POST', path: '/bookings/{id}/count-in', scope: 'custody:write', permission: 'checkin', writes: true,
		summary: 'Count pieces back in on a booking’s line',
		description: 'How many came back fine, are missing or are damaged. Part of what is out is fine: the rest can come later.',
		body: 'CountIn', ok: { status: 200, schema: 'Scanned' }, idOf: 'The booking they come back on.'
	},
	{
		op: 'setDroppedOff', method: 'POST', path: '/bookings/{id}/dropped-off', scope: 'custody:write', permission: 'checkin', writes: true,
		undoes: true, summary: 'Say that gear was dropped off and isn’t scanned yet',
		description: 'The booking isn’t overdue from now on, and each piece checked in later is recorded as back now. The gear still counts as out until then. `on` false takes it back, when something wasn’t there after all.',
		body: 'DroppedOff', ok: { status: 200, schema: 'Booking' }, idOf: 'The booking.'
	},
	{
		op: 'listBorrowers', method: 'GET', path: '/borrowers', scope: 'borrowers:read', summary: 'List borrowers',
		query: [...PAGE, { name: 'q', type: 'string', description: 'Only borrowers whose name or email has these letters.' }],
		ok: { status: 200, schema: 'Borrower', list: true }
	},
	{ op: 'getBorrower', method: 'GET', path: '/borrowers/{id}', scope: 'borrowers:read', summary: 'One borrower', ok: { status: 200, schema: 'Borrower' } },
	{
		op: 'getBookingSteps', method: 'GET', path: '/borrowers/{id}/booking-steps', scope: 'borrowers:read',
		summary: 'What somebody needs before they can book',
		description: 'What each plugin that is on asks of them, done or not, in words for the person themselves. `ready` when nothing for all gear is missing. A booking is still checked when it is made.',
		ok: { status: 200, schema: 'BookingSteps' }
	},
	{
		op: 'createBorrower', method: 'POST', path: '/borrowers', scope: 'borrowers:write', writes: true, summary: 'Add a borrower',
		description: 'Someone with that email already on file is a 409 with the code `exists` and their id in the message.',
		body: 'NewBorrower', ok: { status: 201, schema: 'Borrower' }
	},
	{
		op: 'updateBorrower', method: 'PATCH', path: '/borrowers/{id}', scope: 'borrowers:write', writes: true, undoes: true,
		summary: 'Change a borrower', description: 'Only the fields sent change.', body: 'BorrowerChange',
		ok: { status: 200, schema: 'Borrower' }
	},
	{
		op: 'removeBorrowerDetails', method: 'POST', path: '/borrowers/{id}/remove-details', scope: 'borrowers:remove', writes: true,
		undoes: true, summary: 'Remove somebody’s details for good',
		description: 'Name, email, phone, notes and what plugins keep about them go; their bookings stay under “Removed person”. Signed papers and issued invoices stay as they were. Refused while something is open. It can’t be undone.',
		ok: { status: 200, schema: 'Borrower' }
	},
	{
		op: 'listDeleted', method: 'GET', path: '/deleted', scope: 'any', summary: 'What was deleted',
		description: 'For a program that keeps a copy: the kind and id of each record deleted since this was first kept (version 0.27). Take these away first, then read what changed: an id can be used again by a newer record.',
		query: [
			...PAGE.map((p) => (p.name === 'updated_since' ? { ...p, description: 'Only what was deleted at or after this time.' } : p)),
			{ name: 'kind', type: 'string', values: DELETED_KINDS, description: 'model, kit_model, kit, item, borrower or booking.' }
		],
		tool: false, ok: { status: 200, schema: 'Deleted', list: true }
	},
	{
		op: 'listEmails', method: 'GET', path: '/emails', scope: 'emails:read', summary: 'The email log',
		description: 'Newest first: who, what about, and whether it went. Never the words. `waiting` is tried again by itself; `unsure` may have gone.',
		query: [
			{ name: 'limit', type: 'integer', description: 'How many, 1 to 200. 50 when left out.' },
			{ name: 'before', type: 'integer', description: 'Only older than this id, for the next page.' },
			{ name: 'status', type: 'string', values: EMAIL_STATUSES, description: 'Only these.' },
			{ name: 'booking_id', type: 'integer', description: 'Only those about this booking.' }
		],
		ok: { status: 200, schema: 'EmailLog' }
	},
	{
		op: 'sendEmailAgain', method: 'POST', path: '/emails/{id}/send-again', scope: 'emails:write', writes: true,
		summary: 'Send an email again',
		description: 'One that wasn’t sent, may have gone, or was stopped. Its words are kept two weeks; a sign-in link is never sent again.',
		ok: { status: 200, schema: 'EmailDone' }, idOf: 'The email.'
	},
	{
		op: 'stopEmail', method: 'POST', path: '/emails/{id}/stop', scope: 'emails:write', writes: true, undoes: true,
		summary: 'Stop an email that is waiting', ok: { status: 200, schema: 'EmailDone' }, idOf: 'The email.'
	},
	{
		op: 'listAutoEmails', method: 'GET', path: '/auto-emails', scope: 'emails:read', summary: 'The automatic emails',
		description: 'Every email the program sends by itself: what makes it go, who gets it, its words, whether it is on, and the event that is raised either way.',
		ok: { status: 200, schema: 'AutoEmails' }
	},
	{
		op: 'changeAutoEmail', refuses: [404], method: 'PATCH', path: '/auto-emails', scope: 'emails:write', writes: true, undoes: true,
		summary: 'Change an automatic email',
		description: 'Turn it on or off, or change its words. Turned off, no email goes and its event is still raised, so another tool can answer it.',
		body: 'AutoEmailChange', ok: { status: 200, schema: 'AutoEmail' }
	},
	{
		op: 'listActivity', method: 'GET', path: '/activity', scope: 'activity:read', summary: 'What was done, by whom and when',
		description: 'Newest first, 50 at a time, in the words of the Activity page. Give `entity` and `entity_id` together for the history of one record. What a plugin keeps to a right, like a booking that loses money, comes only with that scope.',
		query: [
			{ name: 'entity', type: 'string', description: 'What kind of record, as `entity` reads: booking, item, invoice and so on.' },
			{ name: 'entity_id', type: 'integer', description: 'And which one.' },
			{ name: 'kind', type: 'string', values: ACTIVITY_KINDS, description: 'Only one kind of thing. Plain sign-ins are left out unless you ask for `all`.' },
			{ name: 'staff_id', type: 'integer', description: 'Only what this person did.' },
			{ name: 'before', type: 'integer', description: 'Only older than this id, for the next page.' }
		],
		ok: { status: 200, schema: 'Activity' }
	},
	{
		op: 'listStaff', method: 'GET', path: '/staff', scope: 'staff:read', summary: 'Who is on the staff',
		description: 'Everybody who can sign in now. Somebody who left isn’t in it.', ok: { status: 200, schema: 'StaffList' }
	},
	{
		op: 'getSetup', refuses: [404], method: 'GET', path: '/setup', scope: 'setup:suggest', summary: 'How the program is set up',
		description: 'Its name, words and time zone, and every plugin: what it does and whether it is installed. Installed plugins come with their settings. Passwords and keys are never answered.',
		query: [{ name: 'plugin', type: 'string', description: 'Only this plugin, by id, with its settings even while it isn’t installed.' }],
		ok: { status: 200, schema: 'Setup' }
	},
	{
		op: 'getSetupQuestions', method: 'GET', path: '/setup/questions', scope: 'setup:suggest',
		summary: 'Questions about how the place works',
		description: 'The set-up guide’s questions, with the answers each takes. Ask the person, then send their answers to suggest settings.',
		ok: { status: 200, schema: 'SetupQuestions' }
	},
	{
		op: 'suggestSetup', method: 'POST', path: '/setup/suggestions', scope: 'setup:suggest', writes: true,
		summary: 'Suggest changes to the set-up',
		description: 'From answers to the questions, a list of changes, or both. Nothing changes until an administrator applies it in the app, at the `url` answered. Give `summary` as a short explanation for them. Removing a plugin, and passwords and keys, are left to a person.',
		body: 'NewSuggestion', ok: { status: 201, schema: 'Suggestion' }
	},
	{
		op: 'getSetupSuggestion', method: 'GET', path: '/setup/suggestions/{id}', scope: 'setup:suggest',
		summary: 'What became of a suggestion', description: '`open` until someone applies or dismisses it.',
		ok: { status: 200, schema: 'Suggestion' }
	}
] as const satisfies readonly Own[];

/** The name of one of the core's addresses. */
export type OpId = (typeof ROUTES)[number]['op'];

/** The route a request names, with its path id, or why none matches (`method` when the path exists another way). */
export function match(method: string, path: string, routes: ReadonlyArray<{ method: string; path: string }> = ROUTES): { route: Route; id: number | null } | { miss: 'path' | 'method' } {
	const clean = '/' + path.replace(/^\/+|\/+$/g, '');
	let pathFound = false;
	for (const r of routes) {
		const re = new RegExp('^' + r.path.replace(/[.]/g, '\\.').replace('{id}', '([1-9][0-9]{0,9})') + '$');
		const m = re.exec(clean);
		// Past the largest number a database id can be, nothing has that id.
		if (!m || Number(m[1] ?? 1) > 2_000_000_000) continue;
		pathFound = true;
		if (r.method !== method.toUpperCase()) continue;
		return { route: r as unknown as Route, id: m[1] ? Number(m[1]) : null };
	}
	return { miss: pathFound ? 'method' : 'path' };
}

/** Every address answered now: the core's, then what plugins add. The core's win, so a plugin can't take one over. */
export function allRoutes(parts: ApiParts | null): Route[] {
	const own = ROUTES as readonly Route[];
	return [...own, ...(parts?.routes ?? []).filter((r) => !own.some((o) => o.op === r.op || (o.method === r.method && o.path === r.path)) && r.path !== '/mcp')];
}
/** Every shape there is now, plugins' too. The core's win. */
export const allSchemas = (parts: ApiParts | null): Record<string, Record<string, unknown>> => ({ ...(parts?.schemas ?? {}), ...SCHEMAS });

const PROGRAM = { type: 'object', properties: { name: S.str, time_zone: S.str, words: { type: 'object', additionalProperties: S.str } } };
const LIST_PIECE = {
	name: S.str, qty: S.int,
	codes: { type: 'array', items: S.str, description: 'The label codes it covers. On a pull list, a few that are on the shelf.' },
	serial: S.str, value_cents: nullable({ type: 'integer', description: 'In cents, for the whole line. Null when nothing says.' })
};
const PICTURE = nullable({ type: 'object', description: 'Its main picture. The address needs no key and never changes, so it can be kept.', properties: { url: S.str, alt: S.str } });
const NAME = nullable({ type: 'string', description: 'Their name. Null for a key without `borrowers:read`.' });
const DAY_ROWS = listOf({
	type: 'object',
	properties: { booking_id: S.id, borrower: NAME, pickup_at: S.time, return_at: S.time, gear: { ...listOf(S.str), description: 'A line each, like “2 × Tripod”.' } }
});
const KIT_CODES = { ...listOf(S.str), description: 'Codes the case also scans as besides its label.' };
const KIT_PART = { type: 'object', properties: { model_id: S.id, model: S.str, qty: S.int } };
const TAGS = {
	...listOf({ type: 'object', properties: { code: S.str, kind: { type: 'string', enum: [...TAG_KINDS] }, added_at: nullable(S.time) } }),
	description: 'Which of its other codes are the numbers in NFC or RFID tags.'
};
const CAME_BACK = {
	came_back_at: { ...S.time, description: 'When it really came back, up to 48 hours ago. Needs the `custody:backdate` scope, or for a person the permission to record an earlier return.' },
	why: { type: 'string', enum: [...EARLIER_WHY], description: 'With `came_back_at`: why it wasn’t recorded then.' }
};

/** The steps of arranging a Home, on the page and here. */
export const HOME_STEPS = [
	'add', 'remove', 'earlier', 'later', 'place', 'size', 'choose', 'words', 'shortcut_add', 'shortcut_remove', 'shortcut_earlier',
	'shortcut_later', 'shortcut_place', 'shortcut_reset', 'reset', 'first', 'first_reset'
] as const;
/** The shapes the core's addresses take and answer, as JSON Schema, by name. */
export const SCHEMAS: Record<string, Record<string, unknown>> = {
	Error: {
		type: 'object', required: ['error'],
		properties: {
			error: {
				type: 'object', required: ['code', 'message'],
				properties: {
					code: S.str, message: { type: 'string', description: 'What is wrong and how to fix it, in plain words.' }, field: S.str,
					fields: { type: 'object', additionalProperties: S.str, description: 'When several parts of a form are wrong: each one’s name, and what is wrong with it.' },
					url: { type: 'string', description: 'Where a person can put it right or finish it, when there is such a page.' }
				}
			}
		}
	},
	Paper: { type: 'object', description: 'A printed paper.', properties: { filename: S.str, base64: { type: 'string', description: 'The PDF’s bytes as base64.' } } },
	Said: { type: 'object', description: 'What was done, in the words the page says.', properties: { message: S.str } },
	About: {
		type: 'object',
		properties: {
			api: { type: 'string', enum: ['v1'] }, program: PROGRAM,
			sign_in: { type: 'object', properties: { app: { type: 'boolean', description: 'People can sign in from an app (`/connect`).' } } },
			openapi: S.str, assistants: S.str
		}
	},
	Connect: {
		type: 'object', required: ['code', 'device'],
		properties: {
			code: { type: 'string', maxLength: 40, description: 'As shown under “Connect a phone”; capitals and the dash don’t matter.' },
			device: { type: 'string', maxLength: 60, description: 'What this app or phone is called, so the person can tell it from their others.' }
		}
	},
	Person: {
		type: 'object',
		properties: { id: S.id, name: S.str, role: S.str, device: S.str, permissions: { ...listOf(S.str), description: 'What their role allows now (`checkout`, `checkin`…): hide what isn’t here.' } }
	},
	Connected: {
		type: 'object',
		properties: {
			token: { type: 'string', description: 'Shown this once. Keep it where the phone keeps passwords.' },
			expires_at: { ...S.time, description: 'When it ends unless it is used before then.' }, person: shape('Person')
		}
	},
	SignedOut: { type: 'object', properties: { signed_out: S.yes } },
	HomeRow: {
		type: 'object', description: 'A line of a widget’s list.',
		properties: {
			text: S.str, href: { type: 'string', description: 'The page it opens.' },
			ref: { type: 'string', description: 'Its number or label.' }, when: { type: 'string', description: 'The time or the day it is about, in words: “9:00 AM”.' }, note: S.str, value: S.str,
			badge: { type: 'object', properties: { text: S.str, tone: { type: 'string', enum: ['ok', 'info', 'warn', 'error'] }, status: { type: 'string', description: 'The state it names, when it is a booking’s or an item’s: `out`, `overdue`.' } } },
			marks: { ...listOf(S.str), description: 'Lines to notice, under it.' },
			print: { type: 'object', description: 'A paper of it to print.', properties: { label: S.str, href: S.str } }
		}
	},
	HomeBody: {
		type: 'object', description: 'What a widget shows: only the parts it has. Show `empty` when there is nothing else.',
		properties: {
			title: { type: 'string', description: 'In place of its usual title.' },
			number: { type: 'object', properties: { value: S.str, hint: S.str, tone: { type: 'string', enum: ['ok', 'warn', 'error'] }, href: S.str } },
			tiles: listOf({ type: 'object', properties: { label: S.str, value: S.str, href: S.str, tone: S.str } }),
			rows: listOf(shape('HomeRow')),
			parts: listOf({
				type: 'object',
				properties: { title: S.str, tone: S.str, text: S.str, rows: listOf(shape('HomeRow')), links: listOf({ type: 'object', properties: { label: S.str, href: S.str, note: S.str } }) }
			}),
			chart: {
				type: 'object',
				properties: {
					items: listOf({ type: 'object', properties: { label: S.str, value: nullable({ type: 'number' }), say: S.str, shown: S.str, href: S.str } }),
					over: S.str, unit: S.str, whole: { type: 'number' },
					figure: { type: 'object', description: 'The numbers are a figure’s: money in whole cents, a share in percent.', properties: { unit: S.str, average: { type: 'boolean' }, currency: S.str } },
					was: {
						type: 'object', description: 'The days before, point for point.',
						properties: { name: S.str, now: S.str, items: listOf({ type: 'object', properties: { value: nullable({ type: 'number' }), say: S.str } }) }
					},
					view: { type: 'string', enum: ['line', 'bars', 'area'] }
				}
			},
			text: S.str, empty: S.str, links: listOf({ type: 'object', properties: { label: S.str, href: S.str } }),
			away: { type: 'boolean', description: 'There is nothing to say, so the page leaves it out.' }
		}
	},
	HomeWidgetNow: { type: 'object', properties: { key: S.str, title: S.str, body: nullable(shape('HomeBody')), failed: { type: 'boolean', description: 'It couldn’t be read just now.' } } },
	HomeShortcut: { type: 'object', properties: { href: S.str, label: S.str, icon: S.str } },
	Home: {
		type: 'object',
		properties: {
			own: { type: 'boolean', description: 'False while it is the Home everybody starts from.' },
			widgets: listOf({
				type: 'object',
				properties: {
					id: { type: 'string', description: 'Its place on this Home, for a step.' }, key: S.str, title: S.str,
					size: { type: 'string', enum: ['sixth', 'quarter', 'third', 'half', 'full'] }, choice: nullable(S.str),
					text: { type: 'string', description: 'A note’s or a heading’s own words.' }, body: nullable(shape('HomeBody')), failed: S.yes
				}
			}),
			shortcuts: listOf(shape('HomeShortcut'))
		}
	},
	HomeOffers: {
		type: 'object',
		properties: {
			widgets: listOf({
				type: 'object',
				properties: { key: S.str, title: S.str, about: S.str, group: S.str, icon: S.str, sizes: listOf(S.str), choices: listOf({ type: 'object', properties: { key: S.str, label: S.str } }) }
			}),
			pages: listOf(shape('HomeShortcut'))
		}
	},
	HomeStep: {
		type: 'object', required: ['do'],
		properties: {
			do: {
				type: 'string', enum: [...HOME_STEPS],
				description: 'What to do. `first` makes this Home the one everybody without their own starts from and `first_reset` takes that back; both need the right to change settings.'
			},
			id: { type: 'string', description: 'The widget on this Home: for `remove`, `earlier`, `later`, `place`, `size`, `choose` and `words`.' },
			key: { type: 'string', description: 'Which widget to add.' }, size: S.str, choice: S.str,
			text: { type: 'string', description: 'A note’s or a heading’s words.' },
			before: { type: 'string', description: 'With `place`, the widget’s id (or the shortcut’s page) to go before. Left out: to the end.' },
			href: { type: 'string', description: 'The page, for the shortcut steps.' }
		}
	},
	Found: {
		type: 'object',
		properties: {
			kind: { type: 'string', enum: ['item', 'kit', 'model'], description: 'model: counted stock, by its own label.' },
			item: nullable({ allOf: [shape('Item')] }), kit: nullable({ allOf: [shape('KitWithItems')] }),
			model: nullable({ allOf: [shape('Model')] }),
			option_id: nullable({ type: 'integer', description: 'The option the label is for, when the model has options.' })
		}
	},
	SetDetail: {
		type: 'object', required: ['field'],
		properties: {
			field: { type: 'string', description: 'Its name, like Brand, or its `key`.' },
			value: { type: 'string', maxLength: 2000, description: 'As a person types it: money as 250.00, a date as 2026-12-10, yes or no. Empty: emptied.' }
		}
	},
	DetailFieldList: {
		type: 'object', properties: {
			data: listOf({
				type: 'object',
				properties: {
					key: S.str, on: { type: 'string', enum: ['model', 'kit_model', 'item', 'borrower'] }, label: S.str, group: S.str,
					type: { type: 'string', enum: ['text', 'number', 'money', 'date', 'yesno', 'select'] }, choices: listOf(S.str)
				}
			})
		}
	},
	Details: {
		type: 'object',
		properties: {
			fields: listOf({
				type: 'object',
				properties: {
					key: S.str, label: S.str, group: { type: 'string', description: 'What it belongs to: Basics, More details, or a plugin’s name.' },
					value: { type: 'string', description: 'As a person types it: money as 250.00, a date as 2026-12-10, yes or empty.' },
					shown: { type: 'string', description: 'As a person reads it; empty when nothing is set.' }
				}
			})
		}
	},
	Category: { type: 'object', properties: { id: S.id, name: S.str } },
	Location: { type: 'object', properties: { id: S.id, name: S.str, place: { type: 'integer', description: 'Where it is in the order staff walk the locations in: 1 is first.' } } },
	LocationChange: { type: 'object', required: ['place'], properties: { place: { type: 'integer', minimum: 1, description: 'The place to put it at, up to the number of locations.' } } },
	EmailLog: {
		type: 'object',
		properties: {
			emails: listOf({
				type: 'object',
				properties: {
					id: S.id, at: S.time, kind: S.str, to: S.str, subject: S.str, status: { type: 'string', enum: [...EMAIL_STATUSES] },
					came_back: nullable({
						type: 'string', enum: ['bounced', 'spam'],
						description: 'It was sent and came back, or somebody marked it as spam. `error` says why. Only services that report it.'
					}), error: S.str,
					tries: S.int, next_try_at: nullable(S.time), booking_id: nullable(S.id), can_send_again: S.yes
				}
			}),
			next_before: nullable(S.id)
		}
	},
	Activity: {
		type: 'object',
		properties: {
			activity: listOf({
				type: 'object',
				properties: {
					id: S.id, at: S.time, staff: { ...nullable(S.str), description: 'Who did it. Null for the program itself, a key or a customer.' },
					what: { type: 'string', description: 'In words, like “Booking made”.' },
					detail: { type: 'string', description: 'What it says about it, or empty.' }, entity: S.str, entity_id: nullable(S.id),
					name: { ...nullable(S.str), description: 'The record’s own name now.' },
					gear: { ...nullable(S.str), description: 'The gear or plugin it was about.' }
				}
			}),
			next_before: nullable(S.id)
		}
	},
	StaffList: { type: 'object', properties: { staff: listOf({ type: 'object', properties: { id: S.id, name: S.str, role: { type: 'string', enum: ['admin', 'staff'] } } }) } },
	EmailDone: { type: 'object', properties: { id: S.id, status: { type: 'string', enum: ['waiting', 'stopped'] } } },
	AutoEmails: { type: 'object', properties: { auto_emails: listOf({ $ref: '#/components/schemas/AutoEmail' }) } },
	AutoEmail: {
		type: 'object',
		properties: {
			id: { type: 'string', description: 'Like `reminders.overdue`. The event has the same name.' }, plugin: nullable(S.str), label: S.str,
			when: S.str, goes_to: S.str, on: S.yes, own_words: S.yes, subject: S.str, body: S.str,
			placeholders: listOf({ type: 'object', properties: { key: S.str, label: S.str } })
		}
	},
	AutoEmailChange: {
		type: 'object', required: ['id'],
		properties: {
			id: { type: 'string', maxLength: 80 }, on: { type: 'boolean' }, subject: { type: 'string', maxLength: 200 },
			body: { type: 'string', maxLength: 4000 }, reset: { type: 'boolean', description: 'Go back to the words it came with.' }
		}
	},
	Deleted: {
		type: 'object',
		properties: {
			id: { type: 'integer', description: 'This line’s own number, for `after`.' }, kind: { type: 'string', enum: [...DELETED_KINDS] },
			record_id: S.id, deleted_at: S.time,
			replaced_by: nullable({ type: 'integer', description: 'The id of the record it was made part of (two of the same model, kit model or person combined), or null.' })
		}
	},
	Day: {
		type: 'object',
		properties: {
			date: { type: 'string', format: 'date' }, now: S.time, pickups: DAY_ROWS, due_back: DAY_ROWS, overdue: DAY_ROWS,
			dropped_off: {
				...listOf({ type: 'object', properties: { booking_id: S.id, borrower: NAME, pickup_at: S.time, return_at: S.time, gear: listOf(S.str), dropped_off_at: S.time } }),
				description: 'Left at the counter and not scanned in yet, whichever day it was due.'
			},
			keep: {
				...listOf({ type: 'object', properties: { name: S.str, code: S.str, qty: S.int, from_booking_id: S.id, to_booking_id: S.id, pickup_at: S.time } }),
				description: 'What comes back that day and goes out again before it ends: keep it at the counter.'
			}
		}
	},
	Model: {
		type: 'object',
		properties: {
			id: S.id, name: S.str, category: nullable(S.str), category_id: nullable(S.id),
			code: nullable({ type: 'string', description: 'Counted stock’s own label.' }), picture: PICTURE, description: S.str,
			tracking: { type: 'string', enum: ['serial', 'bulk'] },
			in_service: { type: 'integer', description: 'Items in service (labeled models), or pieces on hand less in repair (counted models).' },
			location: nullable({ type: 'string', description: 'Where counted stock is kept. Null for a labeled model: each of its items has its own.' }),
			options: { type: 'array', items: { type: 'object', properties: { id: S.id, name: S.str } } }, updated_at: UPDATED
		}
	},
	Item: {
		type: 'object',
		properties: {
			id: S.id, code: S.str, other_codes: { ...listOf(S.str), description: 'Codes it also scans as, like a maker’s barcode.' }, tags: TAGS,
			model_id: S.id, model: S.str, option_id: nullable(S.id), serial: S.str,
			status: { type: 'string', enum: ['in_service', 'maintenance', 'retired', 'lost'] }, kit_id: nullable(S.id), location: nullable(S.str),
			out: { type: 'boolean' }, booking_id: nullable({ type: 'integer', description: 'The booking it is out on.' }),
			due_at: nullable({ ...S.time, description: 'When it is due back, while it is out.' }), updated_at: UPDATED
		}
	},
	ItemChange: {
		type: 'object', minProperties: 1,
		properties: {
			status: { type: 'string', enum: [...ITEM_STATUSES] }, serial: { type: 'string', maxLength: 80 },
			location: { type: 'string', maxLength: 80, description: 'Where it lives. A new name makes a new location; empty leaves it with none.' }
		}
	},
	Replace: {
		type: 'object', required: ['why'],
		properties: {
			why: { type: 'string', enum: ['retired', 'lost'], description: 'Worn out or broken, or lost.' },
			serial: { type: 'string', maxLength: 80, description: 'The new one’s serial number, if it has one.' }
		}
	},
	NewModel: {
		type: 'object', required: ['name'],
		properties: {
			name: { type: 'string', maxLength: 120 }, category: { type: 'string', maxLength: 60 },
			tracking: { type: 'string', enum: ['serial', 'bulk'], description: 'serial: each piece has its own label. bulk: counted. serial when left out.' },
			count: { type: 'integer', minimum: 0, maximum: 100_000, description: 'At most 200 when each has a label.' }
		}
	},
	ModelChange: {
		type: 'object', minProperties: 1,
		properties: {
			name: { type: 'string', maxLength: 120 },
			category: { type: 'string', maxLength: 60, description: 'By its name. Empty leaves it with none.' },
			description: { type: 'string', maxLength: NOTE_MAX },
			location: { type: 'string', maxLength: 80, description: 'Where counted stock is kept. A new name makes a new location; empty leaves it with none. Refused for a labeled model.' }
		}
	},
	NewItems: {
		type: 'object',
		properties: {
			count: { type: 'integer', minimum: 1, maximum: 200 },
			serials: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 80 }, description: 'One for each, instead of `count`.' },
			codes: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 200 }, description: 'The blank labels that are on them already, one for each, in the same order.' },
			option_id: { type: 'integer', description: 'One option of the model.' }
		}
	},
	Gone: { type: 'object', properties: { deleted: { type: 'boolean', enum: [true] }, id: S.id } },
	Duplicate: { type: 'object', properties: { count: { type: 'integer', minimum: 1, maximum: 50, description: 'How many; 1 when left out.' } } },
	Shortage: {
		type: 'object',
		properties: {
			booking_id: S.id, borrower_id: S.id, borrower: NAME, gear: { ...S.str, description: 'The model, option or kind of kit.' }, model_id: nullable(S.id), option_id: nullable(S.id),
			kit_model_id: nullable(S.id), needs: S.int, free: S.int, pickup_at: S.time, return_at: S.time, soon: S.yes
		}
	},
	OutPiece: {
		type: 'object',
		properties: {
			booking_id: S.id, borrower_id: S.id, borrower: NAME, group: nullable({ ...S.str, description: 'Their class, group or company. Null for a key without `borrowers:read`.' }),
			item_id: nullable({ ...S.id, description: 'Null for counted stock.' }), code: { ...S.str, description: 'What its label says.' }, model_id: S.id, name: S.str, category_id: nullable(S.id), category: nullable(S.str),
			kit: nullable({ ...S.str, description: 'The kit it went out in.' }), qty: S.int, out_at: S.time, return_at: S.time, dropped_at: nullable({ ...S.time, description: 'Left at the counter then, and not scanned in yet.' }),
			overdue: S.yes, days_late: { type: 'integer', description: 'How many days ago it was due. 0 on the day itself, and for what isn’t late.' }
		}
	},
	Out: { type: 'object', properties: { out: listOf(shape('OutPiece')), total: S.int } },
	Shortages: { type: 'object', properties: { shortages: listOf(shape('Shortage')) } },
	WaysOut: {
		type: 'object',
		properties: {
			shortages: listOf(shape('Shortage')),
			instead: listOf({
				type: 'object',
				properties: {
					name: { ...S.str, description: 'What there is too little of.' }, like: listOf({ type: 'object', properties: { name: S.str, free: S.int } }), next: nullable({
						...S.str, description: 'When there would be enough for as long, in words.'
					})
				}
			})
		}
	},
	ShortWithout: {
		type: 'object',
		properties: {
			bookings: listOf({ type: 'object', properties: { booking_id: S.id, borrower: NAME, gear: S.str, needs: S.int, free: S.int, pickup_at: S.time, return_at: S.time } })
		}
	},
	ItemsAdded: { type: 'object', properties: { item_ids: { type: 'array', items: { type: 'integer' } } } },
	StockCount: {
		type: 'object', required: ['on_hand'],
		properties: {
			on_hand: { type: 'integer', minimum: 0, maximum: 100_000, description: 'All there are, those out and in repair included.' },
			in_repair: { type: 'integer', minimum: 0, maximum: 100_000, description: '0 when left out.' },
			option_id: { type: 'integer', description: 'One option of the model.' }
		}
	},
	NewKit: {
		type: 'object', required: ['name'],
		properties: {
			name: { type: 'string', maxLength: 80 },
			kind: { type: 'string', maxLength: 80, description: 'What kind of kit it is. Left out, the name without its number.' },
			code: { type: 'string', maxLength: 200, description: 'The blank label that is on it already.' }
		}
	},
	KitChange: {
		type: 'object', minProperties: 1,
		properties: {
			name: { type: 'string', maxLength: 80 }, status: { type: 'string', enum: [...ITEM_STATUSES] },
			location: { type: 'string', maxLength: 80, description: 'Put on every item in it. A new name makes a new location; empty leaves them with none.' }
		}
	},
	MoveItems: { type: 'object', required: ['item_ids'], properties: { item_ids: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'integer' } } } },
	MovedItems: { type: 'object', properties: { moved: S.int } },
	LabelQueue: {
		type: 'object',
		properties: {
			labels: listOf({
				type: 'object',
				properties: {
					kind: { type: 'string', enum: ['item', 'kit'] }, id: S.id, code: S.str, name: S.str,
					why: { type: 'string', enum: ['new', 'worn'], description: '`new`: the program just made its code. `worn`: to print again.' },
					added_at: S.time
				}
			})
		}
	},
	BlankLabelCount: { type: 'object', required: ['count'], properties: { count: { type: 'integer', minimum: 1, maximum: 300 } } },
	BlankLabels: { type: 'object', properties: { codes: listOf(S.str), made_at: S.time } },
	...LABEL_SCHEMAS,
	QueueLabels: { type: 'object', properties: { item_ids: { type: 'array', maxItems: 500, items: { type: 'integer' } }, kit_ids: { type: 'array', maxItems: 500, items: { type: 'integer' } } } },
	LabelsAdded: { type: 'object', properties: { added: S.int } },
	LabelsRemoved: { type: 'object', properties: { removed: S.int } },
	PrintedLabels: { type: 'object', required: ['codes'], properties: { codes: { type: 'array', minItems: 1, maxItems: 500, items: { type: 'string' }, description: 'As printed on the labels.' } } },
	LabelsPrinted: { type: 'object', properties: { printed: S.int } },
	KitItem: { type: 'object', required: ['item_id'], properties: { item_id: { type: 'integer' }, move: { type: 'boolean', description: 'Take it out of the kit it is in first.' } } },
	Pictures: {
		type: 'object',
		properties: {
			pictures: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						id: S.id, url: S.str, alt: S.str, width: { type: 'integer' }, height: { type: 'integer' },
						from: { type: 'string', description: 'The site it came from, or empty.' },
						from_url: { type: 'string', description: 'The page it came from, or empty.' }
					}
				}
			}
		}
	},
	PictureSites: {
		type: 'object', required: ['sites'],
		properties: { sites: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 2000 }, description: 'Names like `example.com`.' } }
	},
	PictureLinks: {
		type: 'object',
		properties: {
			links: listOf({
				type: 'object',
				properties: {
					id: S.id, model_id: nullable(S.int), kit_model_id: nullable(S.int), name: { type: 'string', description: 'The model’s name.' }, url: S.str,
					site: { type: 'string', description: 'The site it needs: its own, or one its address led to.' }, site_allowed: S.yes,
					state: { type: 'string', enum: [...LINK_STATES] }, why: { type: 'string', description: 'Why it failed, in words. Empty otherwise.' }, created_at: S.time
				}
			}),
			next_before: { ...nullable(S.int), description: '`before` for the next page. Null on the last one.' }
		}
	},
	NewPictureLink: {
		type: 'object', required: ['url'],
		properties: {
			url: { type: 'string', maxLength: 2000, description: 'The picture’s own address, https.' },
			model_id: { type: 'integer', minimum: 1, description: 'The model. Give this or `kit_model_id`.' }, kit_model_id: { type: 'integer', minimum: 1, description: 'The kit model.' }
		}
	},
	NewLink: { type: 'object', properties: { link: nullable(S.int) } },
	NewPicture: {
		type: 'object', required: ['picture', 'shows'],
		properties: {
			picture: { type: 'string', description: 'The file’s bytes as base64. The body may be up to 4.5 MB here.' },
			shows: { type: 'string', maxLength: 250, description: 'What it shows, for people who can’t see it.' },
			from: { type: 'string', maxLength: 2000, description: 'The web address of the page it came from. Kept beside it for staff.' }
		}
	},
	MainPicture: { type: 'object', required: ['main'], properties: { main: { type: 'integer', minimum: 1, description: 'The id of the picture to put first.' } } },
	NewCode: {
		type: 'object', required: ['code'],
		properties: {
			code: { type: 'string', maxLength: 200, description: 'As the scanner or reader gave it.' },
			kind: { type: 'string', enum: [...TAG_KINDS], description: 'For a tag. Left out: a printed code.' }
		}
	},
	Kit: { type: 'object', properties: { id: S.id, code: S.str, other_codes: KIT_CODES, tags: TAGS, name: S.str, kit_model_id: S.id, kit_model: S.str, status: S.str, updated_at: UPDATED } },
	KitWithItems: {
		type: 'object',
		properties: {
			id: S.id, code: S.str, other_codes: KIT_CODES, tags: TAGS, name: S.str, kit_model_id: S.id, kit_model: S.str, status: S.str,
			item_ids: listOf(S.id), locations: {
				...listOf(S.str), description: 'Where its items are kept: one, unless they are apart.'
			}, items: listOf({ type: 'object', properties: { id: S.id, code: S.str, model: S.str, out: S.yes } }),
			check: nullable({
				type: 'object', description: 'Beside what its kind should hold (`/kit-models/{id}/contents`). Null when that has no list.',
				properties: { matches: S.yes, short: { ...listOf(KIT_PART), description: 'What it lacks, and how many.' }, extra: { ...listOf(KIT_PART), description: 'What is in it and not on the list.' } }
			}),
			updated_at: UPDATED
		}
	},
	CombinePreview: {
		type: 'object',
		properties: {
			problem: nullable({ type: 'string', description: 'Why they can’t be combined, in words.' }),
			moves: listOf({ type: 'object', properties: { what: { type: 'string', description: 'Where it is kept: Items, Bookings, a plugin’s name.' }, records: S.int } })
		}
	},
	Combine: {
		type: 'object', required: ['with'],
		properties: {
			with: { type: 'integer', description: 'The one that goes: it becomes part of the one in the address.' },
			name: { type: 'string', maxLength: 120, description: 'What the one is called from now on. Left out: the name it has.' }
		}
	},
	Combined: { type: 'object', properties: { id: S.id, name: S.str, moved: { type: 'integer', description: 'How many records name this one now.' } } },
	KitContents: { type: 'object', properties: { contents: listOf(KIT_PART), usual: { ...listOf(KIT_PART), description: 'What most of its kits hold now: a list to start from.' } } },
	NewKitContents: {
		type: 'object', required: ['contents'],
		properties: {
			contents: {
				type: 'array', maxItems: 200,
				items: { type: 'object', required: ['model_id', 'qty'], properties: { model_id: { type: 'integer' }, qty: { type: 'integer', minimum: 1, maximum: 999 } } },
				description: 'Each model once.'
			}
		}
	},
	KitModel: { type: 'object', properties: { id: S.id, name: S.str, picture: PICTURE, kits_in_service: { type: 'integer' }, updated_at: UPDATED } },
	AvailabilityByDay: {
		type: 'object',
		properties: {
			model_id: nullable(S.id), kit_model_id: nullable(S.id), option_id: nullable(S.id),
			days: listOf({ type: 'object', properties: { date: { type: 'string', format: 'date' }, free: { type: 'integer', description: 'The fewest free at any time that day.' } } })
		}
	},
	Availability: { type: 'object', properties: { model_id: nullable(S.id), kit_model_id: nullable(S.id), option_id: nullable(S.id), from: S.time, to: S.time, free: { type: 'integer' } } },
	Line: { type: 'object', properties: { model_id: nullable(S.id), kit_model_id: nullable(S.id), option_id: nullable(S.id), qty: { type: 'integer', minimum: 1, maximum: 999 } } },
	BookedLine: {
		type: 'object',
		properties: {
			id: { type: 'integer', description: 'The line’s own id, for counting out and in.' },
			name: { type: 'string', description: 'What it is, in words.' }, model_id: nullable(S.id), kit_model_id: nullable(S.id),
			option_id: nullable(S.id), qty: S.int
		}
	},
	Booking: {
		type: 'object',
		properties: {
			id: S.id, borrower_id: S.id, borrower: NAME,
			note: nullable({ type: 'string', description: 'The note on the booking. Null for a key without `borrowers:read`.' }), overdue: S.yes,
			status: { type: 'string', enum: ['draft', 'reserved', 'out', 'returned', 'cancelled'] }, pickup_at: S.time, return_at: S.time,
			no_end: {
				type: 'boolean',
				description: 'It has no end date: never late, and `return_at` is then a stand-in far in the year 9999. Once everything is back, `return_at` is when it came back and this is false.'
			},
			dropped_off_at: nullable({ ...S.time, description: 'When its gear was left at the counter without a scan. Not overdue from then on.' }),
			created_at: S.time, lines: listOf(shape('BookedLine')), updated_at: UPDATED
		}
	},
	BookingGear: { type: 'object', properties: {
		items: listOf({ type: 'object', properties: { item_id: S.id, code: S.str, model: S.str, line_id: S.id, kit_id: nullable(S.id), out_at: S.time, in_at: nullable(S.time) } }),
		counted: listOf({
			type: 'object',
			properties: { line_id: S.id, model_id: S.id, model: S.str, option_id: nullable(S.id), out: { type: 'integer', description: 'Out now.' }, back: S.int, missing: S.int, damaged: S.int }
		}),
		waiting: listOf({
			type: 'object',
			properties: {
				code: { type: 'string', description: 'Empty for counted stock with no label.' }, name: S.str, since: S.time, waiting_id: S.id,
				ready: { type: 'boolean', description: 'Set aside before the pickup. Otherwise it waits on something, such as a signature.' },
				qty: nullable({ type: 'integer', description: 'Counted stock: how many.' }),
				line_id: nullable({ type: 'integer', description: 'Counted stock: the booking’s line.' })
			}
		})
	} },
	ListPiece: { type: 'object', properties: LIST_PIECE },
	BookingList: { type: 'object', properties: {
		kind: { type: 'string', enum: [...LISTS] }, booking_id: S.id, borrower: NAME, status: S.str, pickup_at: S.time, return_at: S.time,
		late: { type: 'boolean', description: 'Past its return time with something still out.' },
		grouped_by: { type: 'string', description: 'What gear is grouped by, in words: “Category”.' },
		groups: listOf({ type: 'object', properties: { name: { type: 'string', description: 'Empty when gear isn’t grouped.' }, rows: listOf({ type: 'object', properties: {
			...LIST_PIECE, kit: S.yes, counted: { type: 'boolean', description: 'Counted stock: no label on each piece.' },
			where: { type: 'string', description: 'Where it is kept, or each place with a semicolon between. When none is there now, where they are kept. Only on a pull list.' },
			inside: listOf(shape('ListPiece')), notes: { type: 'array', items: S.str, description: 'What to know about it, in words.' }
		} }) } }),
		pieces: { type: 'integer', description: 'How many pieces, the ones inside kits included. On a pull list a kit counts as one.' },
		pieces_back: { type: 'integer', description: 'On a checkout list: how many of `pieces` are back already. 0 on the others.' },
		to_go: { type: 'integer', description: 'On a checkout list: how many that are booked haven’t gone out yet, a kit as one. 0 on the others.' },
		value_cents: nullable({ type: 'integer', description: 'What it is all worth in cents, when values are kept and shown on lists. On a checkout list, what hasn’t come back.' }),
		value_complete: { type: 'boolean', description: 'False when something on it has no value kept: `value_cents` is then what the rest is worth.' },
		pdf: nullable({ type: 'object', description: 'The printed list. Null unless asked for.', properties: { filename: S.str, base64: S.str } })
	} },
	NewBooking: {
		type: 'object', required: ['borrower_id', 'pickup_at', 'lines'],
		properties: {
			borrower_id: S.id, pickup_at: S.time, return_at: { ...S.time, description: 'When it is due back. Needed unless `no_end` is true.' },
			no_end: { type: 'boolean', description: 'True for a loan with no end date, in place of `return_at`.' },
			note: { type: 'string', maxLength: 500 },
			lines: { type: 'array', minItems: 1, maxItems: 50, items: { $ref: '#/components/schemas/Line' } }
		}
	},
	BookingChange: {
		type: 'object',
		properties: { return_at: S.time, no_end: { type: 'boolean', description: 'True takes the end date away, in place of `return_at`.' }, note: { type: 'string', maxLength: 500 } }
	},
	LineChange: {
		type: 'object', required: ['qty'],
		properties: {
			model_id: { type: 'integer', description: 'A model (or give kit_model_id).' },
			kit_model_id: { type: 'integer', description: 'A kit model (or give model_id).' },
			option_id: { type: 'integer', description: 'One option of the model.' },
			qty: { type: 'integer', minimum: 0, maximum: 999, description: 'How many the booking should have in all; 0 takes it off.' }
		}
	},
	SetAside: {
		type: 'object',
		properties: {
			code: { type: 'string', maxLength: 200, description: 'The label’s code. Or send `line_id` and `qty`.' },
			line_id: { type: 'integer', description: 'Counted stock: one of the booking’s lines.' },
			qty: { type: 'integer', minimum: 1, maximum: 999 },
			option_id: nullable({ type: 'integer', description: 'Which option, on a line that takes any.' })
		}
	},
	PutBack: { type: 'object', required: ['waiting_id'], properties: { waiting_id: S.id } },
	Ready: {
		type: 'object',
		properties: {
			message: { type: 'string', description: 'What happened, in words.' }, booking_id: S.id,
			ready: { type: 'integer', description: 'How many are set aside now.' },
			to_go: { type: 'integer', description: 'How many are still to go out, those included.' }
		}
	},
	HandedOver: {
		type: 'object',
		properties: {
			booking_id: S.id, out: { type: 'integer', description: 'How many went out.' },
			waiting: { type: 'integer', description: 'How many entries still wait.' },
			refused: listOf({ type: 'object', properties: { name: S.str, message: S.str } })
		}
	},
	Scan: { type: 'object', required: ['code'], properties: { code: { type: 'string', maxLength: 200, description: 'The label’s code, like CAM-0012.' } } },
	ScanIn: {
		type: 'object', required: ['code'],
		properties: { code: { type: 'string', maxLength: 200, description: 'The label’s code, like CAM-0012.' }, booking_id: { type: 'integer', description: 'Only from this booking.' }, ...CAME_BACK }
	},
	DroppedOff: { type: 'object', required: ['on'], properties: { on: { type: 'boolean', description: 'True: it was left here. False: it wasn’t all there after all.' } } },
	CountOut: {
		type: 'object', required: ['line_id', 'qty'],
		properties: { line_id: S.id, qty: { type: 'integer', minimum: 1, maximum: 999 }, option_id: { type: 'integer', description: 'Which option went, on a line that takes any.' } }
	},
	CountIn: {
		type: 'object', required: ['line_id'],
		properties: {
			line_id: S.id, option_id: { type: 'integer', description: 'Which option came back, when the model has options.' },
			back: { type: 'integer', minimum: 0, maximum: 999, description: 'Came back fine.' },
			missing: { type: 'integer', minimum: 0, maximum: 999 }, damaged: { type: 'integer', minimum: 0, maximum: 999 },
			note: { type: 'string', maxLength: 300 }, ...CAME_BACK
		}
	},
	Scanned: {
		type: 'object',
		properties: {
			message: { type: 'string', description: 'What happened, in words.' }, booking_id: nullable(S.id),
			item_id: nullable({ type: 'integer', description: 'The one item checked in.' }),
			notes: { type: 'array', items: { type: 'string' }, description: 'What plugins say with a check-out or a check-in, such as that its service is due. Nothing was stopped.' }
		}
	},
	NewBorrower: { type: 'object', required: ['name', 'email'], properties: { name: S.str, email: S.str, phone: S.str, group: { type: 'string', description: 'A class, team or company.' } } },
	BorrowerChange: { type: 'object', minProperties: 1, properties: { name: S.str, email: S.str, phone: S.str, group: { type: 'string', description: 'Empty takes them out of their group.' } } },
	Me: {
		type: 'object',
		properties: {
			key: nullable({ type: 'object', description: 'Null for a person signed in from an app.', properties: { name: S.str, scopes: { type: 'array', items: S.str } } }),
			person: nullable({ allOf: [shape('Person')], description: 'Null for a key.' }), program: PROGRAM, now: S.time
		}
	},
	Setup: {
		type: 'object',
		properties: {
			program: {
				type: 'object',
				properties: {
					name: S.str, time_zone: S.str, template: S.str,
					gear_group: { type: 'string', description: 'What gear is grouped by on lists and invoices: none, category, location or field:<key>.' },
					gear_group_invoices: { type: 'string', enum: ['yes', 'no'] },
					list_values: { type: 'string', enum: ['yes', 'no'], description: 'Whether lists show what gear is worth.' }
				}
			}, words: { type: 'object', additionalProperties: S.str },
			plugins: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						id: S.str, name: S.str, description: S.str, category: S.str, best_for: { type: 'array', items: S.str },
						installed: { type: 'boolean' }, needs: { type: 'array', items: S.str, description: 'What it still waits for before it works.' },
						settings: { type: 'array', items: { type: 'object', properties: { key: S.str, label: S.str, hint: S.str, type: S.str, value: {} } } }
					}
				}
			}
		}
	},
	SetupQuestions: {
		type: 'object',
		properties: {
			questions: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						id: S.str, ask: S.str, hint: S.str, many: { type: 'boolean', description: 'Several answers may be given.' },
						options: { type: 'array', items: { type: 'object', properties: { value: S.str, label: S.str } } }
					}
				}
			}
		}
	},
	SetupChange: {
		type: 'object', required: ['kind'],
		properties: {
			kind: {
				type: 'string', enum: ['install', 'setting', 'word', 'program'],
				description: 'install: a plugin. setting: one of a plugin’s settings. word: one of the program’s words. program: its name, its time zone or how it lists gear.'
			},
			plugin: { type: 'string', description: 'For install and setting: the plugin’s id.' },
			key: { type: 'string', description: 'For setting: the setting’s key. For program: name, time_zone, gear_group, gear_group_invoices or list_values.' },
			word: { type: 'string', description: 'For word: borrower, borrowers, staff, room, booking, bookings or gear.' },
			value: { description: 'For setting, word and program: the new value (text, a number, or true or false).' }
		}
	},
	NewSuggestion: {
		type: 'object', minProperties: 1,
		properties: {
			summary: { type: 'string', maxLength: 1000, description: 'Why, in a sentence or two, for the person deciding.' },
			answers: { type: 'object', description: 'Question id to the answer’s value, or a list of values where the question takes several.' },
			changes: { type: 'array', maxItems: 60, items: { $ref: '#/components/schemas/SetupChange' } }
		}
	},
	Suggestion: {
		type: 'object',
		properties: {
			id: S.id, status: { type: 'string', enum: ['open', 'applied', 'dismissed'] },
			url: { type: 'string', description: 'Where a person looks it over and applies it.' }, summary: S.str,
			changes: { type: 'array', items: { type: 'object', properties: { what: S.str, from: S.str, to: S.str } } },
			result: { type: 'string', description: 'Once applied: what was changed, a line each.' }, created_at: S.time,
			decided_at: nullable(S.time)
		}
	},
	Borrower: {
		type: 'object',
		properties: {
			id: S.id, name: S.str, email: S.str, phone: S.str, group: S.str, updated_at: UPDATED,
			details_removed_at: nullable({ ...S.time, description: 'When their details were taken off for good. Take them out of your own records too. Null for everyone else.' })
		}
	},
	BookingSteps: {
		type: 'object',
		properties: {
			ready: { type: 'boolean' },
			steps: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						done: { type: 'boolean' }, label: S.str, text: { type: 'string', description: 'More about it. Left out when there is none.' },
						for: { type: 'string', description: 'Only for some gear: which. Left out when it is for all.' }
					}
				}
			}
		}
	},
	OpenApi: { type: 'object', description: 'An OpenAPI 3.0 document.' }
};

const ERRORS: Record<number, string> = {
	400: 'The request is wrong: the message says what to fix.',
	401: 'No key or token, or one that isn’t valid (turned off, signed out or mistyped).',
	403: 'The key doesn’t have the scope this needs, or the person’s role doesn’t allow it.',
	404: 'Nothing with that id, or no such address.',
	409: 'Refused by the program’s rules (not free, a hold, gear out), or already done or under way.',
	422: 'Understood, but it can’t be done with what was sent: the message says why.',
	429: 'Too many requests for this key: wait `Retry-After` seconds.'
};

/**
 * The OpenAPI 3.0 document, from ROUTES and SCHEMAS.
 * @param origin This installation's address.
 * @param version The API's version, `1`.
 * @param parts What installed plugins add.
 * @returns The document.
 */
export function openApi(origin: string, version: string, parts: ApiParts | null = null) {
	const paths: Record<string, Record<string, unknown>> = {};
	for (const r of allRoutes(parts)) {
		const ok = r.ok.list
			? {
				type: 'object', required: ['data', 'next_after'],
				properties: {
					data: { type: 'array', items: { $ref: `#/components/schemas/${r.ok.schema}` } },
					next_after: { type: 'integer', nullable: true, description: 'Pass as `after` for the next page; null on the last.' }
				}
			}
			: { $ref: `#/components/schemas/${r.ok.schema}` };
		const codes = new Set(
			r.scope === null
				? (r.body ? [400, 403, 429] : [])
				: [401, 403, 429, ...(r.path.includes('{id}') || r.plugin ? [404] : []), ...(r.query?.length || r.body ? [400] : []), ...(r.writes ? [409] : [])]
		);
		for (const c of r.refuses ?? []) codes.add(c);
		const responses: Record<string, unknown> = { [String(r.ok.status)]: { description: r.summary, content: { 'application/json': { schema: ok } } } };
		for (const c of codes) responses[String(c)] = { description: ERRORS[c], content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
		const parameters = [
			...(r.path.includes('{id}') ? [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }] : []),
			...(r.query ?? []).map((q) =>
				({
					name: q.name, in: 'query', required: !!q.required, description: q.description,
					schema: { type: q.type, ...(q.format ? { format: q.format } : {}), ...(q.values ? { enum: [...q.values] } : {}) }
				})),
			...(r.headers ?? []).map((h) => ({ name: h.name.replace(/(^|-)[a-z]/g, (c) => c.toUpperCase()), in: 'header', required: !!h.required, description: h.description, schema: { type: h.type } })),
			...(r.writes && r.once !== false
				? [{
					name: 'Idempotency-Key', in: 'header', required: false,
					description: 'Your own name for this request (up to 200 characters). Sent again within a day, it answers what the first one did instead of doing it twice.',
					schema: { type: 'string', maxLength: 200 }
				}]
				: [])
		];
		paths[r.path] ??= {};
		paths[r.path][r.method.toLowerCase()] = {
			operationId: r.op,
			summary: r.summary,
			...(r.description ? { description: r.description } : {}),
			...(r.scope
				? {
					security: [...(r.visitor === 'only' ? [] : [{ key: [] }]), ...(r.visitor ? [{ site: [] }] : [])],
					...(r.scope === 'any' ? {} : { 'x-scope': r.scope }), ...(r.plugin ? { 'x-plugin': r.plugin } : {})
				}
				: { security: [] }),
			...(parameters.length ? { parameters } : {}),
			...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: { $ref: `#/components/schemas/${r.body}` } } } } } : {}),
			responses
		};
	}
	return {
		openapi: '3.0.3',
		info: {
			title: 'CineCheck API', version,
			description: 'Read the catalog, bookings and borrowers; make and change bookings; check gear out and in; add borrowers; and suggest settings; and whatever installed plugins add (`x-plugin`). Every request carries `Authorization: Bearer …` with an API key an administrator made (`cck_…`), or the token of an app a person signed in from (`cca_…`, from `/connect`). A key needs the scope named in `x-scope`; a person needs a role that allows it. Within v1 things are added, never taken away or changed: ignore what you don’t know.'
		},
		servers: [{ url: `${origin}/api/v1` }],
		security: [{ key: [] }],
		components: {
			securitySchemes: {
				key: { type: 'http', scheme: 'bearer', description: 'An API key (cck_…), or an app’s own token (cca_…).' },
				site: { type: 'http', scheme: 'bearer', description: 'A website key (ccs_…), which may stand in a public page: only for the addresses that name it, and only from the sites it is for.' }
			},
			schemas: allSchemas(parts)
		},
		paths
	};
}
