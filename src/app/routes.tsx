import { createBrowserRouter, Outlet, useLocation } from "react-router";
import { KioskPrinterAlertModal } from "./components/KioskPrinterAlertModal";
import { Home } from "./screens/Home";
import { PeopleCount } from "./screens/PeopleCount";
import { BonusSelection } from "./screens/BonusSelection";
import { TemplateSelection } from "./screens/TemplateSelection";
import { PhotoArrangement } from "./screens/PhotoArrangement";
import { AddOnQuestion } from "./screens/AddOnQuestion";
import { BonusGuide } from "./screens/BonusGuide";
import { PhotoArrangementA4 } from "./screens/PhotoArrangementA4";
import { BingkaiA4Page } from "./screens/BingkaiA4Page";
import { FlowerHotwheelsPage } from "./screens/AddOns/FlowerHotwheelsPage";
import { KeychainOptions } from "./screens/AddOns/Keychainoptions";
import { KeychainArrangement } from "./screens/AddOns/Keychainarrangement";
import { IdCardOptions } from "./screens/AddOns/IdCardOptions";
import { IdCardArrangement } from "./screens/AddOns/Idcardarrangement";
import { StoryQuestion } from "./screens/AddOns/Storyquestion";
import { CompletePage } from "./screens/AddOns/Completepage";
import { SoftcopySend } from "./screens/AddOns/SoftcopySend";
import { LoyaltyCard } from "./screens/LoyaltyCard";
import { AdminDashboardPage } from "./screens/AdminDashboardPage";
import { AdminReportsPage } from "./screens/AdminReportsPage";
import { AdminCashierPage } from "./screens/AdminCashierPage";
import { AdminMessagePage } from "./screens/AdminMessagePage";
import { AdminTemplatePage } from "./screens/AdminTemplatePage";
import { AdminTemplateEditorPage } from "./screens/AdminTemplateEditorPage";
import { AdminPrinterPage } from "./screens/AdminPrinterPage";
import { AdminBranchesPage } from "./screens/AdminBranchesPage";
import { AdminPrintHistoryPage } from "./screens/AdminPrintHistoryPage";
import { AdminBoothStatusPage } from "./screens/AdminBoothStatusPage";
import { AdminKioskThemePage } from "./screens/AdminKioskThemePage";
import { AdminStoragePage } from "./screens/AdminStoragePage";
import { AdminPricingPage } from "./screens/AdminPricingPage";
import { AdminBrandingPage } from "./screens/AdminBrandingPage";
import { AdminLicensePage } from "./screens/AdminLicensePage";
import { PasFotoPage } from "./screens/AddOns/PasFoto";
import { KioskThemeProvider, useKioskTheme } from "../context/KioskThemeContext";
import { PricingProvider } from "../context/PricingContext";
import { BrandingProvider } from "../context/BrandingContext";
import { LicenseProvider } from "../context/LicenseContext";
import { SecurityProvider } from "../context/SecurityContext";
import { KioskLockoutGuard } from "./components/KioskLockoutGuard";
import { PriceSetupGuard } from "./components/PriceSetupGuard";
import { AdminRouteGuard } from "./components/AdminRouteGuard";
import { CameraPlugWatcher } from "./components/CameraPlugWatcher";
import { SettingsReloader } from "./components/SettingsReloader";
import { ScreenPresence } from "./components/ScreenPresence";

function ThemedOutlet({ isAdmin }: { isAdmin: boolean }) {
  const { theme } = useKioskTheme();
  return <div data-kiosk-theme={!isAdmin ? "active" : undefined} data-kiosk-assets={!isAdmin ? theme.assetPack : undefined} className="contents"><Outlet /></div>;
}

function RootLayout() {
  const location = useLocation();
  const isAdmin = location.pathname.startsWith("/admin");
  return (
    <SecurityProvider>
      <KioskThemeProvider>
        <PricingProvider>
          <BrandingProvider>
            <LicenseProvider>
              <ThemedOutlet isAdmin={isAdmin} />
              {!isAdmin && <KioskPrinterAlertModal />}
              {!isAdmin && <PriceSetupGuard />}
              {!isAdmin && <KioskLockoutGuard />}
              {!isAdmin && <SettingsReloader />}
              {!isAdmin && <ScreenPresence />}
              <CameraPlugWatcher />
            </LicenseProvider>
          </BrandingProvider>
        </PricingProvider>
      </KioskThemeProvider>
    </SecurityProvider>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      {
        path: "/",
        Component: Home,
      },
      {
        path: "/people-count",
        Component: PeopleCount,
      },
      {
        path: "/bonus",
        Component: BonusSelection,
      },
      {
        path: "/templates",
        Component: TemplateSelection,
      },
      {
        path: "/arrange-photos",
        Component: PhotoArrangement,
      },
      {
        path: "/bonus-guide",
        Component: BonusGuide,
      },
      {
        path: "/add-ons",
        Component: AddOnQuestion,
      },
      {
        path: "/arrange-photos-a4",
        Component: PhotoArrangementA4,
      },
      {
        path: "/bingkaiA4",
        Component: BingkaiA4Page,
      },
      {
        path: "/bingkai4R",
        Component: BingkaiA4Page,
      },
      {
        path: "/flower-hotwheels",
        Component: FlowerHotwheelsPage,
      },
      {
        path: "/cetak-bingkai3d-10r",
        Component: FlowerHotwheelsPage,
      },
      {
        path: "/cermin-foto-3d",
        Component: FlowerHotwheelsPage,
      },
      {
        path: "/boneka-tabung",
        Component: FlowerHotwheelsPage,
      },
      {
        path: "/puzzle-foto",
        Component: FlowerHotwheelsPage,
      },
      {
        path: "/photo-calender",
        Component: FlowerHotwheelsPage,
      },
      {
        path: "/keychain",
        Component: KeychainOptions,
      },
      {
        path: "/keychain-arrangement",
        Component: KeychainArrangement,
      },
      {
        path: "/id-card",
        Component: IdCardOptions,
      },
      {
        path: "/idcard-arrangement",
        Component: IdCardArrangement,
      },
      {
        path: "/story-question",
        Component: StoryQuestion,
      },
      {
        path: "/softcopy-send",
        Component: SoftcopySend,
      },
      {
        path: "/complete",
        Component: CompletePage,
      },
      {
        path: "/loyalty",
        Component: LoyaltyCard,
      },
      {
        path: "/pasfoto",
        Component: PasFotoPage,
      },
      {
        element: <AdminRouteGuard />,
        children: [
          {
            path: "/admin",
            Component: AdminDashboardPage,
          },
          {
            path: "/admin/cashier",
            Component: AdminCashierPage,
          },
          {
            path: "/admin/reports",
            Component: AdminReportsPage,
          },
          {
            path: "/admin/message",
            Component: AdminMessagePage,
          },
          {
            path: "/admin/templates",
            Component: AdminTemplatePage,
          },
          {
            path: "/admin/templates/new",
            Component: AdminTemplateEditorPage,
          },
          {
            path: "/admin/templates/edit/:id",
            Component: AdminTemplateEditorPage,
          },
          {
            path: "/admin/printers",
            Component: AdminPrinterPage,
          },
          {
            path: "/admin/branches",
            Component: AdminBranchesPage,
          },
          {
            path: "/admin/print-history",
            Component: AdminPrintHistoryPage,
          },
          {
            path: "/admin/booths",
            Component: AdminBoothStatusPage,
          },
          {
            path: "/admin/kiosk-theme",
            Component: AdminKioskThemePage,
          },
          {
            path: "/admin/storage",
            Component: AdminStoragePage,
          },
          {
            path: "/admin/pricing",
            Component: AdminPricingPage,
          },
          {
            path: "/admin/branding",
            Component: AdminBrandingPage,
          },
          {
            path: "/admin/license",
            Component: AdminLicensePage,
          },
        ],
      },
    ],
  },
]);
