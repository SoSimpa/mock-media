{{ config(materialized='table') }}

-- Demo: surrogate key equals natural user_id (matches legacy Node builder).
select
  user_id as user_sk,
  user_id,
  username,
  display_name,
  created_at,
  signup_date
from {{ ref('stg_users') }}
