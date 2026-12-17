{{ config(materialized='table') }}

select * from (
  values
    (1, 'feed'),
    (2, 'profile'),
    (3, 'post')
) as t(surface_sk, surface_code)
