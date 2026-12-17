-- Singular reconciliation: warehouse view facts must match SQLite view_events count.
select 1 as drift
where (
  (select count(*) from {{ ref('fact_post_views') }})
  <>
  (select count(*) from {{ source('oltp', 'view_events') }})
)
