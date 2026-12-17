{{
  config(
    materialized='incremental',
    unique_key='event_id',
    incremental_strategy='delete+insert',
    on_schema_change='sync_all_columns'
  )
}}

with src as (
  select *
  from {{ ref('stg_view_events') }}
  {% if is_incremental() %}
    {% if var('partition_date', '') != '' %}
      where cast(started_at as date) = cast('{{ var("partition_date") }}' as date)
    {% else %}
      where ingested_at > (
        select coalesce(max(ingested_at), timestamp '1970-01-01') from {{ this }}
      )
    {% endif %}
  {% endif %}
),
surf as (
  select surface_code, surface_sk from {{ ref('dim_surface') }}
)
select
  {{ sk_hash('view', 's.event_id') }} as view_sk,
  s.event_id,
  s.post_id as post_sk,
  s.user_id as user_sk,
  {{ date_sk('s.started_at') }} as date_sk,
  coalesce(surf.surface_sk, 3) as surface_sk,
  s.session_id,
  s.dwell_ms,
  s.started_at,
  s.ingested_at
from src s
left join surf on surf.surface_code = s.surface
