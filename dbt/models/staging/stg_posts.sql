select
  p.id as post_id,
  p.author_id as author_user_id,
  p.body,
  cast(p.created_at as timestamp) as created_at,
  cast(substr(p.created_at, 1, 10) as date) as created_date,
  p.media_path is not null as has_media,
  coalesce(s.views, 0) as view_count,
  (select count(*) from {{ source('oltp', 'likes') }} l where l.post_id = p.id) as like_count,
  (select count(*) from {{ source('oltp', 'comments') }} c where c.post_id = p.id) as comment_count,
  (select count(*) from {{ source('oltp', 'reposts') }} r where r.post_id = p.id) as repost_count,
  (select count(*) from {{ source('oltp', 'bookmarks') }} b where b.post_id = p.id) as bookmark_count
from {{ source('oltp', 'posts') }} p
left join {{ source('oltp', 'post_stats_lifetime') }} s on s.post_id = p.id
