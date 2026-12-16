import { Suspense } from "react";
import { LoadingState } from '../components/LoadingState';
import { recoverableLazy as lazy } from "../components/recoverable-lazy";
import type { PageProps } from "./WorkbenchShared";
import "./workbench.css";
const Missions = lazy(() => import("./Missions"));
const RunHistory = lazy(() => import("./RunHistory"));
const Delivery = lazy(() => import("./Delivery"));
export default function WorkbenchPages({
  path,
  ...props
}: PageProps & { path: string }) {
  const delivery = path.match(/^\/delivery(?:\/([^/]+))?\/?$/);
  return (
    <Suspense fallback={<LoadingState>正在准备工作页面…</LoadingState>}>
      {path === "/runs" ? (
        <RunHistory {...props} />
      ) : delivery ? (
        <Delivery key={path} {...props} projectId={delivery[1]} />
      ) : (
        <Missions
          path={path}
          request={props.request}
          navigate={props.navigate}
        />
      )}
    </Suspense>
  );
}
