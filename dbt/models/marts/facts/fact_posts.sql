{{ config(materialized='table') }}

select
  post_id as post_sk,
  author_user_id as author_user_sk,
  {{ date_sk('created_at') }} as date_sk,
  created_at,
  like_count,
  comment_count,
  repost_count,
  bookmark_count,
  view_count
from {{ ref('stg_posts') }}
