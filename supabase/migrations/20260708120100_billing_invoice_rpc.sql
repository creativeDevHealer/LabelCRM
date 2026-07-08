-- Atomic invoice-number allocator (used by issueTaxInvoiceForSession).

create or replace function public.allocate_billing_invoice_number()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  n bigint;
begin
  update public.billing_invoice_sequence
  set next_number = next_number + 1
  where id = 1
  returning next_number - 1 into n;
  if n is null then
    insert into public.billing_invoice_sequence (id, next_number)
    values (1, 2)
    on conflict (id) do update
      set next_number = public.billing_invoice_sequence.next_number + 1
    returning next_number - 1 into n;
  end if;
  return n;
end;
$$;

revoke all on function public.allocate_billing_invoice_number() from public;
grant execute on function public.allocate_billing_invoice_number() to service_role;
