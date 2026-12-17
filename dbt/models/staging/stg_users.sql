select
  id as user_id,
  username,
  display_name,
  cast(created_at as timestamp) as created_at,
  cast(substr(created_at, 1, 10) as date) as signup_date
from {{ source('oltp', 'users') }}
