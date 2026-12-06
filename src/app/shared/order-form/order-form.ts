import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PAYFAST, PRODUCT, SITE, formatRand, standsTotal } from '../../core/site';

type Delivery = 'courier' | 'pickup';
/** payfast: pay for the stands now. later: EFT on collection, or after the courier quote. */
type Payment = 'payfast' | 'later';

const MAX_QUANTITY = 20;
const ADDRESS_MAX = 400;
const PHONE = /^\+?[\d\s()-]{9,20}$/;
/** The order is kept here while the buyer is on PayFast, so it can be sent on WhatsApp after. */
const STORAGE_KEY = 'bike-stand-order';
/** With PayFast off there is nothing to choose: everyone pays by EFT later. */
const DEFAULT_PAYMENT: Payment | null = PAYFAST.enabled ? null : 'later';

interface OrderValue {
  quantity: number;
  delivery: Delivery | null;
  name: string;
  phone: string;
  address: string;
  payment: Payment | null;
  notes: string;
}

/**
 * Order form. There is no server: the order goes to us as a pre-filled WhatsApp message.
 * Buyers can first pay for the stands on PayFast; they come back with a reference that is added
 * to the WhatsApp message, and we check it in the PayFast dashboard.
 */
@Component({
  selector: 'app-order-form',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-form.html',
  styleUrl: './order-form.scss',
})
export class OrderForm {
  private readonly document = inject(DOCUMENT);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly maxQuantity = MAX_QUANTITY;
  protected readonly unitPrice = formatRand(PRODUCT.price);
  protected readonly payfastEnabled = PAYFAST.enabled;

  protected readonly form = this.fb.group({
    quantity: [1, [Validators.required, Validators.min(1), Validators.max(MAX_QUANTITY)]],
    delivery: this.fb.control<Delivery | null>(null, Validators.required),
    /** Name, phone and address are only asked for courier orders. */
    name: ['', Validators.maxLength(80)],
    phone: [''],
    address: ['', Validators.maxLength(ADDRESS_MAX)],
    payment: this.fb.control<Payment | null>(DEFAULT_PAYMENT, Validators.required),
    notes: ['', Validators.maxLength(500)],
  });

  private readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  protected readonly delivery = computed(() => this.value().delivery);
  protected readonly payment = computed(() => this.value().payment);
  protected readonly total = computed(() => {
    const qty = Number(this.value().quantity);
    return Number.isInteger(qty) && qty >= 1 && qty <= MAX_QUANTITY
      ? formatRand(standsTotal(qty))
      : null;
  });

  /** Set after a valid submit; the WhatsApp link stays available in case the pop-up was blocked. */
  protected readonly sentUrl = signal<string | null>(null);
  protected readonly emailUrl = signal<string | null>(null);
  protected readonly submitted = signal(false);
  /** Back from PayFast: the paid order's WhatsApp link, or 'cancelled'. */
  protected readonly paidUrl = signal<string | null>(null);
  protected readonly paidRef = signal<string | null>(null);
  protected readonly paymentCancelled = signal(false);

  constructor() {
    const { delivery, name, phone, address, payment } = this.form.controls;

    // Courier orders need a name, phone number and address for the courier; collection needs none.
    delivery.valueChanges.subscribe((d) => {
      const courier = d === 'courier';
      name.setValidators(courier ? [Validators.required, Validators.maxLength(80)] : null);
      phone.setValidators(courier ? [Validators.required, Validators.pattern(PHONE)] : null);
      address.setValidators(
        courier
          ? [Validators.required, Validators.maxLength(ADDRESS_MAX)]
          : Validators.maxLength(ADDRESS_MAX),
      );
      for (const control of [name, phone, address]) control.updateValueAndValidity();
      payment.reset(DEFAULT_PAYMENT);
    });

    if (PAYFAST.enabled) afterNextRender(() => this.handlePayFastReturn());
  }

  protected changeQuantity(step: number): void {
    const control = this.form.controls.quantity;
    const next = Math.min(MAX_QUANTITY, Math.max(1, (Number(control.value) || 0) + step));
    control.setValue(next);
    control.markAsDirty();
  }

  protected showError(name: keyof typeof this.form.controls): boolean {
    const control = this.form.controls[name];
    return control.invalid && (control.touched || this.submitted());
  }

  protected submit(): void {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.document.querySelector<HTMLElement>('.order-form .ng-invalid:not(form)')?.focus();
      return;
    }

    const order = this.form.getRawValue();
    if (order.payment === 'payfast') {
      this.payWithPayFast(order);
      return;
    }

    const message = this.buildMessage(order);
    const whatsapp = this.whatsappUrl(message);
    this.sentUrl.set(whatsapp);
    this.emailUrl.set(
      `mailto:${SITE.email}?subject=${encodeURIComponent('Bike stand order')}` +
        `&body=${encodeURIComponent(message)}`,
    );
    this.document.defaultView?.open(whatsapp, '_blank', 'noopener');
  }

  protected startOver(): void {
    this.form.reset();
    this.submitted.set(false);
    this.sentUrl.set(null);
    this.emailUrl.set(null);
    this.paidUrl.set(null);
    this.paidRef.set(null);
    this.paymentCancelled.set(false);
  }

  /** Saves the order, then posts PayFast's payment form (the browser leaves the site). */
  private payWithPayFast(order: OrderValue): void {
    const ref = `BS-${Date.now().toString(36).toUpperCase()}`;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ref, order }));
    } catch {
      // Without storage the buyer still pays; the return page then asks them to WhatsApp us.
    }

    const here = this.document.defaultView!.location;
    const page = `${here.origin}${here.pathname}`;
    const fields: Record<string, string> = {
      merchant_id: PAYFAST.merchantId,
      merchant_key: PAYFAST.merchantKey,
      return_url: `${page}?payment=done&ref=${ref}#order`,
      cancel_url: `${page}?payment=cancelled#order`,
      m_payment_id: ref,
      amount: standsTotal(order.quantity).toFixed(2),
      item_name: `${order.quantity} x ${PRODUCT.name}`,
    };
    if (order.name.trim()) fields['name_first'] = order.name.trim().slice(0, 100);

    const form = this.document.createElement('form');
    form.method = 'post';
    form.action = PAYFAST.sandbox
      ? 'https://sandbox.payfast.co.za/eng/process'
      : 'https://www.payfast.co.za/eng/process';
    for (const [name, value] of Object.entries(fields)) {
      const input = this.document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.append(input);
    }
    this.document.body.append(form);
    form.submit();
  }

  /** On the way back from PayFast, shows the "send your order" step (or restores the form). */
  private handlePayFastReturn(): void {
    const params = new URLSearchParams(this.document.defaultView?.location.search ?? '');
    const result = params.get('payment');
    if (!result) return;

    let saved: { ref: string; order: OrderValue } | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    } catch {
      saved = null;
    }

    if (result === 'cancelled') {
      if (saved) {
        this.form.controls.delivery.setValue(saved.order.delivery);
        this.form.patchValue(saved.order);
      }
      this.paymentCancelled.set(true);
      return;
    }

    const ref = params.get('ref') ?? saved?.ref ?? '';
    this.paidRef.set(ref);
    const message = saved
      ? this.buildMessage(saved.order, ref)
      : `Hi! I've just paid for a bike stand with PayFast (reference ${ref}).`;
    this.paidUrl.set(this.whatsappUrl(message));
  }

  private whatsappUrl(message: string): string {
    return `https://wa.me/${SITE.whatsappNumber}?text=${encodeURIComponent(message)}`;
  }

  /** `paidRef` is set when the stands were paid on PayFast. */
  private buildMessage(v: OrderValue, paidRef?: string): string {
    const courier = v.delivery === 'courier';
    const total = formatRand(standsTotal(v.quantity));
    const lines = [
      `Hi! I'd like to order a bike stand.`,
      ``,
      `Quantity: ${v.quantity} × ${PRODUCT.name}`,
      `Total: ${total}`,
      courier
        ? `Delivery: Courier to me (please quote the courier fee)`
        : `Delivery: I'll collect in Durbanville`,
    ];
    if (courier) {
      lines.push(
        ``,
        `Name: ${v.name.trim()}`,
        `Contact number: ${v.phone.trim()}`,
        `Delivery address: ${v.address.trim()}`,
      );
    }
    lines.push(
      ``,
      paidRef
        ? `Payment: Paid ${total} with PayFast (reference ${paidRef})` +
            (courier ? `. I'll pay the courier fee once you've quoted it.` : '')
        : courier
          ? `Payment: I'll pay everything once you've quoted the courier fee`
          : `Payment: EFT or instant EFT when I collect`,
    );
    if (v.notes.trim()) lines.push(``, `Message: ${v.notes.trim()}`);
    return lines.join('\n');
  }
}
