// The Svelte half of each plugin's pages, keyed by plugin id and then by the rest of the path.
import type { Component } from 'svelte';
import MaintenancePage from './maintenance/Page.svelte';
import CheckoutAdmin from './checkout-agreement/Admin.svelte';
import CheckoutSign from './checkout-agreement/Sign.svelte';
import CheckoutRecord from './checkout-agreement/Record.svelte';
import CheckoutPaper from './checkout-agreement/Paper.svelte';
import UserAdmin from './user-agreement/Admin.svelte';
import UserSign from './user-agreement/Sign.svelte';
import UserRecord from './user-agreement/Record.svelte';
import StorefrontPage from './storefront/Storefront.svelte';
import StorefrontKiosk from './storefront/Kiosk.svelte';
import KiosksOpen from './kiosks/Open.svelte';
import PortalPage from './portal/Portal.svelte';
import ContractSign from './pricing/ContractSign.svelte';
import TagsOverview from './tags/Overview.svelte';
import Tagging from './tags/Tagging.svelte';
import ReadTags from './tags/ReadTags.svelte';
import SharedClock from './time-tracking/Clock.svelte';
import CounterScreen from './counter-screen/Screen.svelte';
import BoardPage from './dashboards/Board.svelte';
import AllReports from './dashboards/AllReports.svelte';
import ReportPage from './dashboards/Report.svelte';
import TrackingPage from './dashboards/Tracking.svelte';
import CrewPlan from './crew/Plan.svelte';
import CrmDeals from './crm/Deals.svelte';
import VehicleList from './vehicles/List.svelte';
import MailList from './mailbox/List.svelte';
import MailRead from './mailbox/Read.svelte';
import MailWrite from './mailbox/Write.svelte';
import MailSettings from './mailbox/Settings.svelte';
import MailLabels from './mailbox/Labels.svelte';
import MailTemplates from './mailbox/Templates.svelte';
import MailShared from './mailbox/Shared.svelte';
import WorkflowsList from './workflows/List.svelte';
import WorkflowsEditor from './workflows/Editor.svelte';
import WorkflowsRuns from './workflows/Runs.svelte';
import WorkflowsRun from './workflows/Run.svelte';
import WorkflowsTemplates from './workflows/Templates.svelte';
import WorkflowsStart from './workflows/Start.svelte';
import WorkflowsNew from './workflows/New.svelte';

type PageComponent = Component<{ data: Record<string, unknown>; form: Record<string, unknown> | null; /** A public page that is slid in over another one (`SiteLink.drawer`). */ drawer?: boolean }>;
export const PLUGIN_PAGES: Record<string, Record<string, PageComponent>> = {
	maintenance: { '': MaintenancePage as PageComponent },
	'checkout-agreement': { '': CheckoutAdmin as PageComponent, sign: CheckoutSign as PageComponent, record: CheckoutRecord as PageComponent, paper: CheckoutPaper as PageComponent },
	'user-agreement': { '': UserAdmin as PageComponent, sign: UserSign as PageComponent, record: UserRecord as PageComponent },
	'time-tracking': { clock: SharedClock as PageComponent },
	'counter-screen': { screen: CounterScreen as PageComponent },
	tags: { '': TagsOverview as PageComponent, add: Tagging as PageComponent, read: ReadTags as PageComponent },
	storefront: { kiosk: StorefrontKiosk as PageComponent },
	kiosks: { open: KiosksOpen as PageComponent },
	dashboards: { '': BoardPage as PageComponent, all: AllReports as PageComponent, report: ReportPage as PageComponent, tracking: TrackingPage as PageComponent },
	crew: { '': CrewPlan as PageComponent },
	crm: { deals: CrmDeals as PageComponent },
	vehicles: { '': VehicleList as PageComponent },
	mailbox: {
		'': MailList as PageComponent, read: MailRead as PageComponent, write: MailWrite as PageComponent,
		settings: MailSettings as PageComponent, labels: MailLabels as PageComponent, templates: MailTemplates as PageComponent,
		shared: MailShared as PageComponent
	},
	workflows: {
		'': WorkflowsList as PageComponent, edit: WorkflowsEditor as PageComponent, runs: WorkflowsRuns as PageComponent,
		run: WorkflowsRun as PageComponent, templates: WorkflowsTemplates as PageComponent, start: WorkflowsStart as PageComponent, new: WorkflowsNew as PageComponent
	}
};

/** Public pages (/pub/<id>/<key>) a bundled plugin draws itself instead of with blocks: keyed by plugin id, then key. */
export const PUBLIC_PAGES: Record<string, Record<string, PageComponent>> = {
	storefront: { shop: StorefrontPage as PageComponent, cart: StorefrontPage as PageComponent, order: StorefrontPage as PageComponent, confirm: StorefrontPage as PageComponent },
	portal: { signin: PortalPage as PageComponent, link: PortalPage as PageComponent, me: PortalPage as PageComponent },
	pricing: { contract: ContractSign as PageComponent },
	'checkout-agreement': { sign: CheckoutSign as PageComponent }
};
