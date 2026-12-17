select
  'like' as event_type,
  user_id as actor_user_id,
  post_id,
  cast(null as integer) as target_user_id,
  cast(created_at as timestamp) as created_at,
  'likes' as source_table,
  cast(user_id as varchar) || ':' || cast(post_id as varchar) as source_pk
from {{ source('oltp', 'likes') }}

union all

select
  'comment' as event_type,
  author_id as actor_user_id,
  post_id,
  cast(null as integer) as target_user_id,
  cast(created_at as timestamp) as created_at,
  'comments' as source_table,
  cast(id as varchar) as source_pk
from {{ source('oltp', 'comments') }}

union all

select
  'repost' as event_type,
  user_id as actor_user_id,
  post_id,
  cast(null as integer) as target_user_id,
  cast(created_at as timestamp) as created_at,
  'reposts' as source_table,
  cast(user_id as varchar) || ':' || cast(post_id as varchar) as source_pk
from {{ source('oltp', 'reposts') }}

union all

select
  'bookmark' as event_type,
  user_id as actor_user_id,
  post_id,
  cast(null as integer) as target_user_id,
  cast(created_at as timestamp) as created_at,
  'bookmarks' as source_table,
  cast(user_id as varchar) || ':' || cast(post_id as varchar) as source_pk
from {{ source('oltp', 'bookmarks') }}

union all

select
  'follow' as event_type,
  follower_id as actor_user_id,
  cast(null as integer) as post_id,
  followee_id as target_user_id,
  cast(created_at as timestamp) as created_at,
  'follows' as source_table,
  cast(follower_id as varchar) || ':' || cast(followee_id as varchar) as source_pk
from {{ source('oltp', 'follows') }}
