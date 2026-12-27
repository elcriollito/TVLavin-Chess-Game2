import { optionalServerClient } from '../_lib/supabase.js';
import { createMentorMaintenanceHandler } from '../_lib/mentor-maintenance.js';

export default function handler(req, res) {
  return createMentorMaintenanceHandler({ db: optionalServerClient() })(req, res);
}
