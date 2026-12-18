import { IconAlerts, IconOverview, IconProducts, IconRuns, IconSettings, IconStores } from "./icons";

// The app's sections, shared by the sidebar and the command palette.
export const navigation = [
  { to: "/", label: "Overview", icon: <IconOverview /> },
  { to: "/products", label: "Products", icon: <IconProducts /> },
  { to: "/alerts", label: "Alerts", icon: <IconAlerts /> },
  { to: "/runs", label: "Runs", icon: <IconRuns /> },
  { to: "/stores", label: "Stores", icon: <IconStores /> },
  { to: "/settings", label: "Settings", icon: <IconSettings /> },
];
