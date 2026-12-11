import { Navigate, useParams } from 'react-router-dom';
import { oldSettingsAddress } from './topics.ts';

/** An old More address (`/settings/more`, `/settings/more/<id>`, every inbound link and bookmark) lands on General
 *  with the topic that now holds the panel open. */
export function OldSettingsAddress() {
  const { panelId } = useParams();
  return <Navigate to={oldSettingsAddress(panelId)} replace />;
}
