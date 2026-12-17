{{ config(materialized='table') }}

with bounds as (
  select
    min(d) as lo,
    max(d) as hi
  from (
    select signup_date as d from {{ ref('stg_users') }}
    union all
    select created_date from {{ ref('stg_posts') }}
    union all
    select view_date from {{ ref('stg_view_events') }}
    union all
    select cast(created_at as date) from {{ ref('stg_engagement') }}
    union all
    select current_date
  ) x
),
spine as (
  select
    unnest(generate_series(lo, hi, interval '1' day)) as date_id
  from bounds
  where lo is not null and hi is not null
)
select
  {{ date_sk('date_id') }} as date_sk,
  cast(date_id as date) as date_id,
  extract('year' from date_id)::integer as year,
  extract('month' from date_id)::integer as month,
  extract('day' from date_id)::integer as day,
  extract('week' from date_id)::integer as week_of_year,
  -- ISO: Monday=1 .. Sunday=7
  ((extract('dow' from date_id)::integer + 6) % 7) + 1 as day_of_week,
  (((extract('dow' from date_id)::integer + 6) % 7) + 1) >= 6 as is_weekend
from spine
