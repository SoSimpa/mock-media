select
  event_id,
  post_id,
  viewer_id as user_id,
  session_id,
  surface,
  cast(started_at as timestamp) as started_at,
  dwell_ms,
  cast(ingested_at as timestamp) as ingested_at,
  cast(substr(started_at, 1, 10) as date) as view_date
from {{ source('oltp', 'view_events') }}
