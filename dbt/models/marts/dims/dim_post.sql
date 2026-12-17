{{ config(materialized='table') }}

select
  post_id as post_sk,
  post_id,
  author_user_id as author_user_sk,
  substr(body, 1, 80) as body_preview,
  created_at,
  created_date,
  has_media
from {{ ref('stg_posts') }}
