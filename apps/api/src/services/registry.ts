import { SERVICE_IDS, type ServiceId } from '@sofiflix/shared';
import { allDebrid } from './alldebrid';
import type { ServiceDefinition } from './debrid/types';
import { premiumize } from './premiumize/service';
import { realDebrid } from './realdebrid';
import { torBox } from './torbox';

/** The only place that knows which services exist. */
export const SERVICES: Record<ServiceId, ServiceDefinition> = { premiumize, realdebrid: realDebrid, alldebrid: allDebrid, torbox: torBox };
export const isServiceId = (id: string): id is ServiceId => (SERVICE_IDS as readonly string[]).includes(id);
