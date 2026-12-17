{% macro sk_hash(kind, natural_key) -%}
  {# Stable positive surrogate from kind + natural key (DuckDB hash). #}
  abs(hash('{{ kind }}' || ':' || cast({{ natural_key }} as varchar)))
{%- endmacro %}

{% macro sk_hash_expr(expr) -%}
  abs(hash({{ expr }}))
{%- endmacro %}

{% macro date_sk(ts_or_date) -%}
  cast(strftime(cast({{ ts_or_date }} as date), '%Y%m%d') as integer)
{%- endmacro %}
