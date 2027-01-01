// Every plugin this build includes. The app's entry hands this list to the plugin host; the core never imports
// a plugin. A plugin is used only once it is installed under Settings → Plugins.
import type { Plugin } from '../lib/plugin-api.ts';
import { maintenance } from './maintenance/index.ts';
import { checkoutAgreement } from './checkout-agreement/index.ts';
import { userAgreement } from './user-agreement/index.ts';
import { rooms } from './rooms/index.ts';
import { crew } from './crew/index.ts';
import { vehicles } from './vehicles/index.ts';
import { productions } from './productions/index.ts';
import { labCheckin } from './lab-checkin/index.ts';
import { timeTracking } from './time-tracking/index.ts';
import { insights } from './insights/index.ts';
import { quickCheckout } from './quick-checkout/index.ts';
import { walkIn } from './walk-in/index.ts';
import { handoff } from './handoff/index.ts';
import { postmark } from './postmark/index.ts';
import { emailit } from './emailit/index.ts';
import { webhooks } from './webhooks/index.ts';
import { workflows } from './workflows/index.ts';
import { pricing } from './pricing/index.ts';
import { profit } from './profit/index.ts';
import { storefront } from './storefront/index.ts';
import { stripe } from './stripe/index.ts';
import { paypal } from './paypal/index.ts';
import { google } from './google/index.ts';
import { microsoft } from './microsoft/index.ts';
import { assistant } from './assistant/index.ts';
import { terms } from './terms/index.ts';
import { borrowingLimits } from './borrowing-limits/index.ts';
import { hours } from './hours/index.ts';
import { reminders } from './reminders/index.ts';
import { audits } from './audits/index.ts';
import { holds } from './holds/index.ts';
import { insurance } from './insurance/index.ts';
import { certifications } from './certifications/index.ts';
import { calendar } from './calendar/index.ts';
import { waitlist } from './waitlist/index.ts';
import { supply } from './supply/index.ts';
import { staffing } from './staffing/index.ts';
import { studentWorkers } from './student-workers/index.ts';
import { crm } from './crm/index.ts';
import { mailbox } from './mailbox/index.ts';
import { portal } from './portal/index.ts';
import { projects } from './projects/index.ts';
import { incidents } from './incidents/index.ts';
import { api } from './api/index.ts';
import { notify } from './notify/index.ts';
import { dashboards } from './dashboards/index.ts';
import { labelStocks } from './label-stocks/index.ts';
import { counterScreen } from './counter-screen/index.ts';
import { slack } from './slack/index.ts';
import { teams } from './teams/index.ts';
import { rosters } from './rosters/index.ts';
import { semesters } from './semesters/index.ts';
import { kiosks } from './kiosks/index.ts';
import { packagesPlugin } from './packages/index.ts';
import { tags } from './tags/index.ts';
import { pictureSearch } from './picture-search/index.ts';
import { morningList } from './morning-list/index.ts';
import { shiftNotes } from './shift-notes/index.ts';
import { longLoans } from './long-loans/index.ts';
import { groupEmail } from './group-email/index.ts';
import { tasks } from './tasks/index.ts';
import { keywords } from './keywords/index.ts';
import { bookingTimePlugin } from './booking-time/index.ts';

export const PLUGINS: Plugin[] = [
	quickCheckout, walkIn, borrowingLimits, hours, reminders, morningList, shiftNotes, tasks, keywords, longLoans, holds, certifications, calendar, waitlist,
	handoff, productions, rooms, vehicles, crew, labCheckin, timeTracking, staffing, studentWorkers, insights, maintenance, audits, tags,
	pictureSearch, checkoutAgreement, userAgreement, terms, postmark, emailit, webhooks, pricing, profit, bookingTimePlugin, packagesPlugin, crm, mailbox, groupEmail,
	projects, insurance, storefront, kiosks, portal, stripe, paypal, google, microsoft, assistant, supply, incidents, api, notify, dashboards,
	labelStocks, counterScreen, slack, teams, rosters, semesters, workflows
];
