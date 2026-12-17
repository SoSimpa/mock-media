select 1 as drift
where (
  (select count(*) from {{ ref('dim_user') }})
  <>
  (select count(*) from {{ source('oltp', 'users') }})
)
