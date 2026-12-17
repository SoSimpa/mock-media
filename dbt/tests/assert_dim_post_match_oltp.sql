select 1 as drift
where (
  (select count(*) from {{ ref('dim_post') }})
  <>
  (select count(*) from {{ source('oltp', 'posts') }})
)
