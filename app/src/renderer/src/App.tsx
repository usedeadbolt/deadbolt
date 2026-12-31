import { DotField } from "./fx/dot-field";
import { Loader } from "./fx/loader";
import { Activity } from "./screens/Activity";
import { Design } from "./screens/Design";
import { Home } from "./screens/Home";
import { Perps } from "./screens/Perps";
import { Pnl } from "./screens/Pnl";
import { Approvals, Dapps } from "./screens/Safety";
import { Settings } from "./screens/Settings";
import { Receive, Send } from "./screens/Send";
import { Swap } from "./screens/Swap";
import { Setup } from "./screens/Setup";
import { StoreProvider, useStore, type Route } from "./store";
import { ToastHost } from "./ui/kit";
import { Shell } from "./ui/Shell";
import { UnlockDialog } from "./ui/Unlock";
import { DappPrompts } from "./ui/DappPrompts";

const SCREENS: Record<Route, () => React.ReactNode> = {
  home: Home,
  send: Send,
  receive: Receive,
  activity: Activity,
  swap: Swap,
  perps: Perps,
  pnl: Pnl,
  approvals: Approvals,
  dapps: Dapps,
  settings: Settings,
  design: Design,
};

function Root() {
  const { setupMode, setSetupMode } = useStore();
  if (setupMode) return <Setup key={setupMode} mode={setupMode === "recover" ? "recover" : null} onExit={() => setSetupMode(null)} />;
  return (
    <>
      <Shell>
        <Screen />
      </Shell>
      <DappPrompts />
      <UnlockDialog />
    </>
  );
}

function Screen() {
  const { route } = useStore();
  const S = SCREENS[route];
  return <S />;
}

export function App() {
  return (
    <StoreProvider>
      <ToastHost>
        <DotField />
        <Root />
        <Loader />
      </ToastHost>
    </StoreProvider>
  );
}
