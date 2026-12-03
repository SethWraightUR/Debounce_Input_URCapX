import {
  registerSidebarBehavior,
  SidebarItemBehaviors,
} from "@universal-robots/contribution-api";

const behaviors: SidebarItemBehaviors = {
  factory: () => {
    return {
      type: "com-universal-robots-input-debouncer-input-debouncer-sidebar",
      version: "1.0.0",
      // Deactivated until the user turns the sidebar on. `master` is the item's global on/off switch.
      disabled: { master: true },
    };
  },
};

registerSidebarBehavior(behaviors);
