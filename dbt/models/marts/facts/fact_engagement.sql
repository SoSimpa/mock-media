{{
  config(
    materialized='incremental',
    unique_key=['source_table', 'source_pk'],
    incremental_strategy='merge',
    on_schema_change='sync_all_columns'
  )
}}

with src as (
  select *
  from {{ ref('stg_engagement') }}
  {% if is_incremental() %}
    where created_at > (select coalesce(max(created_at), timestamp '1970-01-01') from {{ this }})
  {% endif %}
)
select
  {{ sk_hash_expr("event_type || ':' || source_pk") }} as engagement_sk,
  event_type,
  actor_user_id as actor_user_sk,
  post_id as post_sk,
  target_user_id as target_user_sk,
  {{ date_sk('created_at') }} as date_sk,
  created_at,
  source_table,
  source_pk
from src
