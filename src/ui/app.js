(() => {
  'use strict';

  const UF_CODES = {
    RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17',
    MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27',
    SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41',
    SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53'
  };

  const VIEW_TITLES = {
    dashboard: 'Visão Geral',
    emit: 'Emitir Nota Fiscal',
    invoices: 'Notas Emitidas',
    products: 'Produtos & Controle de Estoque',
    clients: 'Clientes',
    settings: 'Configurações'
  };

  const state = {
    currentView: 'dashboard',
    settings: {
      company: {},
      fiscal: {
        environment: 'homologation',
        nfeSerie: 1,
        nfeNextNumber: 1,
        nfceSerie: 1,
        nfceNextNumber: 1,
        nfseSerie: '1',
        nfseNextDpsNumber: 1,
        defaultCfopInternal: '5102',
        defaultCfopInterstate: '6102',
        defaultCsosn: '102',
        defaultOrigin: '0',
        defaultServiceCode: '130501',
        defaultIssRate: 2.0,
        thermalWidth: '80mm'
      },
      certificate: { configured: false }
    },
    printers: { printers: [], defaultPrinter: '' },
    products: [],
    clients: [],
    invoices: [],
    emitDraft: createEmptyDraft(),
    selectedProductForAdd: null,
    lastAutoCnpjLookedUp: '',
    lastAutoCepLookedUp: '',
    cpfDebounceTimer: null,
    compLogoBase64: ''
  };

  function createEmptyDraft(model = '55') {
    return {
      model,
      anonConsumer: false,
      client: {
        id: null,
        personType: 'PJ',
        cpfCnpj: '',
        name: '',
        tradeName: '',
        ieIndicator: '9',
        ie: '',
        phone: '',
        email: '',
        zipCode: '',
        street: '',
        number: '',
        complement: '',
        neighborhood: '',
        city: '',
        cityCode: '',
        state: '',
        stateCode: ''
      },
      items: [],
      expandedItemIdx: null,
      paymentMethod: '17',
      discount: 0,
      freight: 0,
      freightMode: '9',
      paidAmount: '',
      notes: '',
      dryRun: false
    };
  }

  // ==================== DOM & FORMAT HELPERS ====================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function onlyDigits(v) {
    return String(v || '').replace(/\D+/g, '');
  }

  function escapeHtml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function num(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function fmtMoney(v) {
    return num(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtQty(v) {
    const n = num(v);
    return Number.isInteger(n) ? String(n) : n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  }

  function fmtDoc(v) {
    const d = onlyDigits(v);
    if (d.length === 11) {
      return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    }
    if (d.length === 14) {
      return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    }
    return v || '';
  }

  function fmtCep(v) {
    const d = onlyDigits(v);
    if (d.length === 8) return d.replace(/^(\d{5})(\d{3})$/, '$1-$2');
    return v || '';
  }

  function fmtDateTime(iso) {
    if (!iso) return '-';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return dt.toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function currentMonthIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function debounce(fn, delay = 240) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  // ==================== HTTP API HELPER ====================
  async function api(url, options = {}) {
    const opts = {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
    }
    const resp = await fetch(url, opts);
    const text = await resp.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    if (!resp.ok) {
      const msg = data.error || data.xMotivo || data.message || `Erro HTTP ${resp.status}`;
      const err = new Error(msg);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // ==================== TOASTS & MODAL ====================
  function showToast({ title = '', message = '', type = 'success', duration = 4500, action = null }) {
    const container = $('#toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'toast-error' : type === 'warn' ? 'toast-warn' : ''}`;
    el.innerHTML = `
      ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ''}
      ${message ? `<div class="toast-msg">${escapeHtml(message)}</div>` : ''}
      ${action ? `<div class="toast-actions"></div>` : ''}
    `;
    if (action && action.label && typeof action.onClick === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-xs btn-emerald-soft';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        action.onClick();
        el.remove();
      });
      el.querySelector('.toast-actions').appendChild(btn);
    }
    container.appendChild(el);
    if (duration > 0) {
      setTimeout(() => el.remove(), duration);
    }
    return el;
  }

  function openModal({ title, bodyHtml, footerButtons = [], size = '' }) {
    const backdrop = $('#modalBackdrop');
    const dialog = $('#modalDialog');
    dialog.className = `modal-dialog ${size ? `modal-${size}` : ''}`;
    $('#modalTitle').textContent = title || '';
    $('#modalBody').innerHTML = bodyHtml || '';
    const footer = $('#modalFooter');
    footer.innerHTML = '';

    for (const btnCfg of footerButtons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = btnCfg.className || 'btn btn-outline';
      btn.textContent = btnCfg.label;
      if (btnCfg.id) btn.id = btnCfg.id;
      btn.addEventListener('click', () => btnCfg.onClick && btnCfg.onClick(btn));
      footer.appendChild(btn);
    }

    backdrop.classList.remove('hidden');
  }

  function closeModal() {
    $('#modalBackdrop').classList.add('hidden');
    $('#modalBody').innerHTML = '';
    $('#modalFooter').innerHTML = '';
  }

  // ==================== NAVIGATION & TOPBAR ====================
  function switchView(viewName, opts = {}) {
    if (!VIEW_TITLES[viewName]) return;
    state.currentView = viewName;
    $$('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    $$('.view').forEach((v) => {
      v.classList.toggle('active', v.id === `view-${viewName}`);
    });
    $('#pageTitle').textContent = VIEW_TITLES[viewName];

    if (viewName === 'dashboard') {
      loadDashboard();
    } else if (viewName === 'emit') {
      renderEmitView();
    } else if (viewName === 'invoices') {
      loadInvoices();
    } else if (viewName === 'products') {
      if (typeof opts.lowStock === 'boolean') {
        $('#prodLowStockFilter').checked = opts.lowStock;
      }
      loadProducts();
    } else if (viewName === 'clients') {
      loadClients();
    } else if (viewName === 'settings') {
      loadSettingsView();
    }
  }

  function renderTopBar() {
    const { company = {}, fiscal = {}, certificate = {} } = state.settings;
    const compName = company.tradeName || company.companyName || 'Empresa não configurada';
    const compCnpj = company.cnpj ? fmtDoc(company.cnpj) : 'Configure em Ajustes';
    $('#topbarCompanyName').textContent = compName;
    $('#topbarCompanyCnpj').textContent = compCnpj;

    const certPill = $('#topbarCertBadge');
    const certText = $('#topbarCertText');
    certPill.classList.remove('cert-ok', 'cert-warn', 'cert-missing');
    if (certificate && certificate.configured) {
      const days = num(certificate.daysRemaining, 0);
      if (certificate.isExpired || days <= 0) {
        certPill.classList.add('cert-missing');
        certText.textContent = 'A1 Expirado';
      } else if (days <= 30) {
        certPill.classList.add('cert-warn');
        certText.textContent = `A1 vence em ${days} dias`;
      } else {
        certPill.classList.add('cert-ok');
        certText.textContent = `A1 Válido - vence em ${days} dias`;
      }
    } else {
      certPill.classList.add('cert-missing');
      certText.textContent = 'A1 não configurado';
    }

    const env = fiscal.environment === 'production' ? 'production' : 'homologation';
    $('#envBtnHomolog').classList.toggle('active-homolog', env === 'homologation');
    $('#envBtnProd').classList.toggle('active-prod', env === 'production');
  }

  async function setEnvironment(targetEnv) {
    const current = state.settings.fiscal?.environment || 'homologation';
    if (targetEnv === current) return;
    if (targetEnv === 'production') {
      const ok = window.confirm(
        'ATENÇÃO: Você está ativando o ambiente de PRODUÇÃO.\n\n' +
        'As notas emitidas terão valor fiscal oficial perante a SEFAZ/Prefeitura.\n\n' +
        'Deseja continuar?'
      );
      if (!ok) return;
    }

    try {
      const updated = await api('/api/settings', {
        method: 'PUT',
        body: { fiscal: { ...state.settings.fiscal, environment: targetEnv } }
      });
      if (updated.fiscal || updated.company) {
        state.settings = { ...state.settings, ...updated };
      } else {
        state.settings.fiscal.environment = targetEnv;
      }
      renderTopBar();
      if ($('#fiscEnv')) $('#fiscEnv').value = targetEnv;
      showToast({
        title: targetEnv === 'production' ? 'Ambiente: Produção' : 'Ambiente: Homologação',
        message: targetEnv === 'production'
          ? 'Emissão oficial ativada (Valor Fiscal).'
          : 'Ambiente de testes ativado (Sem valor fiscal).',
        type: targetEnv === 'production' ? 'success' : 'warn'
      });
    } catch (err) {
      showToast({ title: 'Erro ao alterar ambiente', message: err.message, type: 'error' });
    }
  }

  async function refreshSettings() {
    try {
      const data = await api('/api/settings');
      state.settings = {
        company: data.company || {},
        fiscal: { ...state.settings.fiscal, ...(data.fiscal || {}) },
        certificate: data.certificate || { configured: false }
      };
      renderTopBar();
      return state.settings;
    } catch (err) {
      console.error('Erro ao carregar settings:', err);
      return state.settings;
    }
  }

  // ==================== VIEW 1: DASHBOARD ====================
  async function loadDashboard() {
    try {
      const [dash] = await Promise.all([
        api('/api/dashboard'),
        refreshSettings()
      ]);

      const counts = dash.counts || {};
      const nfe = num(counts.nfeMonth);
      const nfce = num(counts.nfceMonth);
      const nfse = num(counts.nfseMonth);
      $('#kpiTotalNotes').textContent = String(nfe + nfce + nfse);
      $('#kpiNotesBreakdown').textContent = `NF-e: ${nfe} • NFC-e: ${nfce} • NFS-e: ${nfse}`;
      $('#kpiMonthRevenue').textContent = fmtMoney(counts.totalMonthValue || 0);
      $('#kpiLowStock').textContent = String(num(counts.lowStockCount));
      $('#kpiClients').textContent = String(num(counts.clientsCount));
      $('#kpiProductsCount').textContent = `${num(counts.productsCount)} produtos/serviços`;

      const certOk = state.settings.certificate?.configured;
      const hasCompany = Boolean(onlyDigits(state.settings.company?.cnpj));
      $('#onboardingBanner').classList.toggle('hidden', certOk && hasCompany);

      const recent = dash.recentInvoices || [];
      const tbody = $('#dashRecentInvoicesBody');
      if (!recent.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Nenhuma nota emitida ainda. Clique em "+ Nova Nota Fiscal" para começar.</td></tr>';
      } else {
        tbody.innerHTML = recent.map((inv) => `
          <tr>
            <td>${renderModelBadge(inv.model)}</td>
            <td class="tabular"><strong>${escapeHtml(inv.nfseNumber || inv.number || '-')}</strong> / ${escapeHtml(inv.serie || 1)}</td>
            <td class="tabular">${fmtDateTime(inv.issuedAt || inv.createdAt)}</td>
            <td>
              <div><strong>${escapeHtml(inv.clientName || 'Consumidor Final')}</strong></div>
              ${inv.clientCpfCnpj ? `<div class="text-muted tabular" style="font-size:11.5px">${escapeHtml(fmtDoc(inv.clientCpfCnpj))}</div>` : ''}
            </td>
            <td class="text-right tabular"><strong>${fmtMoney(inv.totalValue)}</strong></td>
            <td>${renderStatusBadge(inv.status, inv.environment)}</td>
            <td class="text-right">
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-outline" data-act="print" data-id="${inv.id}" data-model="${escapeHtml(inv.model)}">Imprimir</button>
                <button type="button" class="btn btn-xs btn-emerald-soft" data-act="whatsapp" data-id="${inv.id}">WhatsApp</button>
                <button type="button" class="btn btn-xs btn-ghost" data-act="pdf" data-id="${inv.id}">PDF</button>
                <button type="button" class="btn btn-xs btn-ghost" data-act="xml" data-id="${inv.id}">XML</button>
              </div>
            </td>
          </tr>
        `).join('');
      }
    } catch (err) {
      showToast({ title: 'Erro ao carregar Dashboard', message: err.message, type: 'error' });
    }
  }

  // ==================== BADGE RENDERERS ====================
  function renderModelBadge(model) {
    if (model === '55') return '<span class="badge badge-slate">NF-e 55</span>';
    if (model === '65') return '<span class="badge badge-blue">NFC-e 65</span>';
    return '<span class="badge badge-emerald">NFS-e</span>';
  }

  function renderStatusBadge(status, env) {
    const map = {
      authorized: ['Autorizada', 'badge-emerald'],
      simulated: ['Simulada', 'badge-amber'],
      canceled: ['Cancelada', 'badge-rose'],
      rejected: ['Rejeitada', 'badge-rose'],
      error: ['Erro', 'badge-rose']
    };
    const [label, cls] = map[status] || [status || 'Desconhecido', 'badge-slate'];
    const envTag = env === 'homologation' && status === 'authorized' ? ' (Homolog.)' : '';
    return `<span class="badge ${cls}">${escapeHtml(label + envTag)}</span>`;
  }

  function renderStockBadge(p) {
    if (p.itemType === 'service' || p.trackStock === 0 || p.trackStock === false) {
      return '<span class="badge badge-slate">Não controla</span>';
    }
    const stk = num(p.stock);
    const min = num(p.minStock);
    let cls = 'badge-emerald';
    if (stk <= 0 || stk <= min) cls = 'badge-rose';
    else if (min > 0 && stk <= min * 1.5) cls = 'badge-amber';
    return `<span class="badge ${cls} tabular">${fmtQty(stk)} ${escapeHtml(p.unit || 'UN')}</span>`;
  }

  // ==================== VIEW 2: EMITIR NOTA FISCAL ====================
  function renderEmitView() {
    const d = state.emitDraft;
    $$('.model-pill').forEach((b) => b.classList.toggle('active', b.dataset.model === d.model));

    const f = state.settings.fiscal || {};
    if (d.model === '55') {
      $('#emitNumberBadge').textContent = `NF-e Série ${f.nfeSerie || 1} • Próximo Nº ${f.nfeNextNumber || 1}`;
    } else if (d.model === '65') {
      $('#emitNumberBadge').textContent = `NFC-e Série ${f.nfceSerie || 1} • Próximo Nº ${f.nfceNextNumber || 1}`;
    } else {
      $('#emitNumberBadge').textContent = `NFS-e Série ${f.nfseSerie || '1'} • Próxima DPS Nº ${f.nfseNextDpsNumber || 1}`;
    }

    const isNfce = d.model === '65';
    const isNfse = d.model === 'NFSE';
    $('#nfceAnonWrap').classList.toggle('hidden', !isNfce);
    $('#emitAnonConsumer').checked = Boolean(d.anonConsumer && isNfce);
    $('#emitClientFieldsWrap').classList.toggle('hidden', Boolean(d.anonConsumer && isNfce));

    $('#emitClientBlockTitle').textContent = isNfse
      ? 'Tomador do Serviço (CPF ou CNPJ)'
      : 'Cliente / Destinatário (CPF ou CNPJ)';
    $('#emitItemsBlockTitle').textContent = isNfse
      ? 'Serviços Prestados (NFS-e Padrão Nacional)'
      : 'Produtos / Serviços (Tributação Automática Simples / MEI)';

    // Sync client inputs
    const c = d.client;
    const isPf = c.personType === 'PF' || onlyDigits(c.cpfCnpj).length === 11;
    $('#emitClientDoc').value = c.cpfCnpj || '';
    $('#emitClientName').value = c.name || '';
    $('#emitClientTradeName').value = c.tradeName || '';
    $('#emitClientIeInd').value = isPf ? '9' : (c.ieIndicator || '9');
    $('#emitClientIe').value = isPf ? '' : (c.ie || '');
    updateEmitIeFieldState(isPf);
    $('#emitClientPhone').value = c.phone || '';
    $('#emitClientEmail').value = c.email || '';
    $('#emitClientCep').value = c.zipCode || '';
    $('#emitClientStreet').value = c.street || '';
    $('#emitClientNumber').value = c.number || '';
    $('#emitClientComplement').value = c.complement || '';
    $('#emitClientNeighborhood').value = c.neighborhood || '';
    $('#emitClientCity').value = c.city || '';
    $('#emitClientCityCode').value = c.cityCode || '';
    $('#emitClientState').value = c.state || '';
    $('#emitClientStateCode').value = c.stateCode || '';

    // Sync payment & totals inputs
    $('#emitPaymentMethod').value = d.paymentMethod || '17';
    $('#emitDiscount').value = num(d.discount).toFixed(2);
    $('#emitFreight').value = num(d.freight).toFixed(2);
    $('#emitFreightMode').value = d.freightMode || '9';
    $('#emitPaidAmount').value = d.paidAmount === '' ? '' : d.paidAmount;
    $('#emitNotes').value = d.notes || '';
    $('#emitDryRun').checked = Boolean(d.dryRun);

    renderEmitItemsTable();
    recalcEmitTotals();
  }

  function updateEmitIeFieldState(isPf) {
    const ieIndEl = $('#emitClientIeInd');
    const ieEl = $('#emitClientIe');
    if (ieIndEl) {
      if (isPf) ieIndEl.value = '9';
      ieIndEl.disabled = Boolean(isPf);
    }
    if (ieEl) {
      if (isPf) ieEl.value = '';
      ieEl.disabled = Boolean(isPf);
      ieEl.placeholder = isPf ? 'Não exigida para CPF' : 'Opcional / Isento';
    }
  }

  function syncEmitClientFromDom() {
    const c = state.emitDraft.client;
    c.cpfCnpj = $('#emitClientDoc').value.trim();
    const digits = onlyDigits(c.cpfCnpj);
    const isPf = digits.length === 11 || (digits.length === 0 && c.personType === 'PF');
    c.personType = isPf ? 'PF' : 'PJ';
    c.name = $('#emitClientName').value.trim();
    c.tradeName = $('#emitClientTradeName').value.trim();
    c.ieIndicator = isPf ? '9' : $('#emitClientIeInd').value;
    c.ie = isPf ? '' : $('#emitClientIe').value.trim();
    updateEmitIeFieldState(isPf);
    c.phone = $('#emitClientPhone').value.trim();
    c.email = $('#emitClientEmail').value.trim();
    c.zipCode = $('#emitClientCep').value.trim();
    c.street = $('#emitClientStreet').value.trim();
    c.number = $('#emitClientNumber').value.trim();
    c.complement = $('#emitClientComplement').value.trim();
    c.neighborhood = $('#emitClientNeighborhood').value.trim();
    c.city = $('#emitClientCity').value.trim();
    c.cityCode = onlyDigits($('#emitClientCityCode').value);
    const uf = $('#emitClientState').value.trim().toUpperCase();
    c.state = uf;
    c.stateCode = onlyDigits($('#emitClientStateCode').value) || UF_CODES[uf] || '';
  }

  function computeAutoTaxForItem(item) {
    const f = state.settings.fiscal || {};
    const isNormalRegime = String(state.settings.company?.taxRegime || '1') === '3';
    const compUf = (state.settings.company?.state || '').toUpperCase();
    const destUf = (state.emitDraft.client?.state || compUf).toUpperCase();
    const isInternal = state.emitDraft.model === '65' || !compUf || !destUf || compUf === destUf;

    const autoCfop = isInternal
      ? (item.cfopInternal || f.defaultCfopInternal || '5102')
      : (item.cfopInterstate || f.defaultCfopInterstate || '6102');

    return {
      isNormalRegime,
      cfop: item.cfopOverride || autoCfop,
      csosn: item.csosn || f.defaultCsosn || '102',
      cstIcms: item.cstIcms || '00',
      origin: item.origin != null && item.origin !== '' ? String(item.origin) : (f.defaultOrigin || '0'),
      serviceCode: item.serviceCode || f.defaultServiceCode || '130501',
      issRate: item.issRate != null ? num(item.issRate) : num(f.defaultIssRate, 2.0)
    };
  }

  function renderEmitItemsTable() {
    const tbody = $('#emitItemsBody');
    const items = state.emitDraft.items;
    const isNfse = state.emitDraft.model === 'NFSE';

    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty-cell">Nenhum item adicionado. Busque um produto acima ou clique em "+ Item Avulso".</td></tr>';
      return;
    }

    tbody.innerHTML = items.map((item, idx) => {
      const tax = computeAutoTaxForItem(item);
      const sub = num(item.quantity) * num(item.unitPrice);
      const isExpanded = state.emitDraft.expandedItemIdx === idx;
      const icmsLabel = tax.isNormalRegime ? `CST ${escapeHtml(tax.cstIcms)}` : `CSOSN ${escapeHtml(tax.csosn)}`;
      const taxBadge = isNfse
        ? `<span class="badge badge-emerald tabular">cTribNac ${escapeHtml(tax.serviceCode)} • ISS ${tax.issRate}%</span>`
        : `<span class="badge badge-slate tabular">CFOP ${escapeHtml(tax.cfop)} • ${icmsLabel}</span>`;

      let rowHtml = `
        <tr>
          <td class="tabular text-muted">${idx + 1}</td>
          <td>
            <div><strong>${escapeHtml(item.name || 'Item sem descrição')}</strong></div>
            <div class="text-muted" style="font-size:11.5px">${escapeHtml(item.code || 'AVULSO')} • ${escapeHtml(item.unit || 'UN')}</div>
          </td>
          <td class="tabular">${escapeHtml(isNfse ? (item.serviceCode || tax.serviceCode) : (item.ncm || '00000000'))}</td>
          <td>${taxBadge}</td>
          <td class="text-right">
            <input type="number" class="input input-sm text-right tabular item-qty-input" data-idx="${idx}" value="${num(item.quantity, 1)}" min="0.0001" step="any" />
          </td>
          <td class="text-right">
            <input type="number" class="input input-sm text-right tabular item-price-input" data-idx="${idx}" value="${num(item.unitPrice).toFixed(2)}" min="0" step="0.01" />
          </td>
          <td class="text-right tabular"><strong>${fmtMoney(sub)}</strong></td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-xs ${isExpanded ? 'btn-emerald-soft' : 'btn-outline'} item-fiscal-toggle" data-idx="${idx}">Ajuste Fiscal</button>
              <button type="button" class="btn btn-xs btn-danger-outline item-remove-btn" data-idx="${idx}" title="Remover item">×</button>
            </div>
          </td>
        </tr>
      `;

      if (isExpanded) {
        rowHtml += `
          <tr class="fiscal-drawer-row">
            <td colspan="8">
              <div class="fiscal-drawer-box">
                <div class="form-grid grid-4">
                  <div class="col-span-2">
                    <label class="field-label">Descrição na Nota</label>
                    <input type="text" class="input input-sm item-field" data-idx="${idx}" data-field="name" value="${escapeHtml(item.name)}" />
                  </div>
                  <div>
                    <label class="field-label">Unidade</label>
                    <input type="text" class="input input-sm item-field uppercase" data-idx="${idx}" data-field="unit" value="${escapeHtml(item.unit || 'UN')}" maxlength="6" />
                  </div>
                  <div>
                    <label class="field-label">NCM (8 dígitos)</label>
                    <input type="text" class="input input-sm tabular item-field" data-idx="${idx}" data-field="ncm" value="${escapeHtml(item.ncm || '')}" maxlength="8" />
                  </div>
                  <div>
                    <label class="field-label">CFOP (Manual)</label>
                    <input type="text" class="input input-sm tabular item-field" data-idx="${idx}" data-field="cfopOverride" value="${escapeHtml(item.cfopOverride || tax.cfop)}" maxlength="4" />
                  </div>
                  <div>
                    <label class="field-label">${tax.isNormalRegime ? 'CST ICMS (Reg. Normal)' : 'CSOSN (Simples/MEI)'}</label>
                    <input type="text" class="input input-sm tabular item-field" data-idx="${idx}" data-field="${tax.isNormalRegime ? 'cstIcms' : 'csosn'}" value="${escapeHtml(tax.isNormalRegime ? tax.cstIcms : tax.csosn)}" maxlength="4" />
                  </div>
                  <div>
                    <label class="field-label">Origem (0 a 8)</label>
                    <input type="text" class="input input-sm tabular item-field" data-idx="${idx}" data-field="origin" value="${escapeHtml(tax.origin)}" maxlength="1" />
                  </div>
                  <div>
                    <label class="field-label">cTribNac (NFS-e)</label>
                    <input type="text" class="input input-sm tabular item-field" data-idx="${idx}" data-field="serviceCode" value="${escapeHtml(tax.serviceCode)}" maxlength="6" />
                  </div>
                  <div>
                    <label class="field-label">Alíquota ISS (%)</label>
                    <input type="number" class="input input-sm tabular item-field" data-idx="${idx}" data-field="issRate" value="${tax.issRate}" step="0.01" />
                  </div>
                  <div>
                    <label class="field-label">CEST (opcional)</label>
                    <input type="text" class="input input-sm tabular item-field" data-idx="${idx}" data-field="cest" value="${escapeHtml(item.cest || '')}" maxlength="7" />
                  </div>
                  <div>
                    <label class="field-label">Alíquota ICMS (%)</label>
                    <input type="number" class="input input-sm tabular item-field" data-idx="${idx}" data-field="icmsRate" value="${num(item.icmsRate)}" step="0.01" />
                  </div>
                  <div>
                    <label class="field-label">Alíquota IPI (%)</label>
                    <input type="number" class="input input-sm tabular item-field" data-idx="${idx}" data-field="ipiRate" value="${num(item.ipiRate)}" step="0.01" />
                  </div>
                </div>
              </div>
            </td>
          </tr>
        `;
      }

      return rowHtml;
    }).join('');
  }

  function recalcEmitTotals() {
    const subtotal = state.emitDraft.items.reduce((sum, it) => sum + num(it.quantity) * num(it.unitPrice), 0);
    const discount = Math.max(0, num($('#emitDiscount').value));
    const freight = Math.max(0, num($('#emitFreight').value));
    state.emitDraft.discount = discount;
    state.emitDraft.freight = freight;
    const total = Math.max(0, subtotal - discount + freight);

    $('#summarySubtotal').textContent = fmtMoney(subtotal);
    $('#summaryDiscount').textContent = fmtMoney(discount);
    $('#summaryFreight').textContent = fmtMoney(freight);
    $('#summaryTotal').textContent = fmtMoney(total);

    const paidRaw = $('#emitPaidAmount').value;
    state.emitDraft.paidAmount = paidRaw;
    const paid = paidRaw === '' ? total : num(paidRaw);
    const troco = Math.max(0, paid - total);
    $('#emitTrocoPreview').value = fmtMoney(troco);
    return { subtotal, discount, freight, total, paid, troco };
  }

  async function lookupDocumentIntoDraft(rawDoc, silentIfInvalid = false) {
    const digits = onlyDigits(rawDoc);
    if (digits.length !== 11 && digits.length !== 14) {
      if (!silentIfInvalid) {
        showToast({
          title: 'Documento incompleto',
          message: 'Digite 11 dígitos (CPF) ou 14 dígitos (CNPJ) para buscar.',
          type: 'warn'
        });
      }
      return;
    }
    state.lastAutoCnpjLookedUp = digits;
    const btn = $('#emitLookupCnpjBtn');
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Buscando...';
    try {
      const data = await api(`/api/lookup/document/${digits}`);
      syncEmitClientFromDom();
      const c = state.emitDraft.client;

      if (data.type === 'PF') {
        if (data.foundLocally && data.client) {
          applyClientToDraft(data.client);
          showToast({
            title: 'CPF encontrado no cadastro',
            message: data.client.name || fmtDoc(digits)
          });
        } else {
          c.id = null;
          c.personType = 'PF';
          c.cpfCnpj = fmtDoc(digits);
          c.ieIndicator = '9';
          c.ie = '';
          renderEmitView();
          const nameInput = $('#emitClientName');
          if (nameInput && !nameInput.value.trim()) nameInput.focus();
          showToast({
            title: 'CPF válido (Pessoa Física)',
            message:
              'Preencha o Nome e o CEP (o CEP completa endereço e IBGE; o cliente será salvo automaticamente).',
            duration: 6500
          });
        }
        return;
      }

      c.id = data.localClientId || c.id || null;
      c.personType = 'PJ';
      c.cpfCnpj = fmtDoc(digits);
      c.name = data.companyName || data.name || c.name;
      c.tradeName = data.tradeName || c.tradeName;
      c.zipCode = fmtCep(data.zipCode || c.zipCode);
      c.street = data.street || c.street;
      c.number = data.number || c.number;
      c.complement = data.complement || c.complement;
      c.neighborhood = data.neighborhood || c.neighborhood;
      c.city = data.city || c.city;
      c.cityCode = data.cityCode || c.cityCode;
      c.state = (data.state || c.state || '').toUpperCase();
      c.stateCode = data.stateCode || UF_CODES[c.state] || c.stateCode;
      c.phone = data.phone || c.phone;
      c.email = data.email || c.email;
      if (data.ie) {
        c.ie = data.ie;
        c.ieIndicator = '1';
      }
      renderEmitView();
      showToast({ title: 'CNPJ encontrado', message: c.name || digits });
    } catch (err) {
      showToast({
        title: digits.length === 11 ? 'CPF inválido' : 'Consulta CNPJ falhou',
        message: err.message,
        type: 'error'
      });
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }

  async function lookupCepIntoDraft(rawCep, silentIfInvalid = false) {
    const digits = onlyDigits(rawCep);
    if (digits.length !== 8) {
      if (!silentIfInvalid) {
        showToast({ title: 'CEP inválido', message: 'Digite os 8 dígitos do CEP.', type: 'warn' });
      }
      return;
    }
    state.lastAutoCepLookedUp = digits;
    try {
      const d = await api(`/api/lookup/cep/${digits}`);
      syncEmitClientFromDom();
      const c = state.emitDraft.client;
      c.zipCode = fmtCep(digits);
      c.street = d.street || c.street;
      c.neighborhood = d.neighborhood || c.neighborhood;
      c.city = d.city || c.city;
      c.cityCode = d.cityCode || c.cityCode;
      c.state = (d.state || c.state || '').toUpperCase();
      c.stateCode = d.stateCode || UF_CODES[c.state] || c.stateCode;
      renderEmitView();
      showToast({ title: 'CEP preenchido', message: `${c.city}/${c.state}` });
    } catch (err) {
      if (!silentIfInvalid) {
        showToast({ title: 'CEP não encontrado', message: err.message, type: 'error' });
      }
    }
  }

  function applyClientToDraft(cli) {
    const c = state.emitDraft.client;
    c.id = cli.id || null;
    const isPf = cli.personType === 'PF' || onlyDigits(cli.cpfCnpj).length === 11;
    c.personType = isPf ? 'PF' : 'PJ';
    c.cpfCnpj = fmtDoc(cli.cpfCnpj || '');
    c.name = cli.name || '';
    c.tradeName = cli.tradeName || '';
    c.ieIndicator = isPf ? '9' : (cli.ieIndicator || (cli.ie ? '1' : '9'));
    c.ie = isPf ? '' : (cli.ie || '');
    c.phone = cli.phone || '';
    c.email = cli.email || '';
    c.zipCode = fmtCep(cli.zipCode || '');
    c.street = cli.street || '';
    c.number = cli.number || '';
    c.complement = cli.complement || '';
    c.neighborhood = cli.neighborhood || '';
    c.city = cli.city || '';
    c.cityCode = cli.cityCode || '';
    c.state = (cli.state || '').toUpperCase();
    c.stateCode = cli.stateCode || UF_CODES[c.state] || '';
    renderEmitView();
  }

  function addItemToDraft(prod, quantity, unitPrice) {
    const f = state.settings.fiscal || {};
    const item = {
      productId: prod?.id || null,
      code: prod?.code || '',
      barCode: prod?.barCode || '',
      name: prod?.name || 'Item / Serviço',
      itemType: prod?.itemType || (state.emitDraft.model === 'NFSE' ? 'service' : 'product'),
      unit: prod?.unit || (state.emitDraft.model === 'NFSE' ? 'SV' : 'UN'),
      quantity: Math.max(0.0001, num(quantity, 1)),
      unitPrice: Math.max(0, num(unitPrice, prod ? num(prod.sellingPrice) : 0)),
      ncm: prod?.ncm || '',
      cest: prod?.cest || '',
      origin: prod?.origin ?? f.defaultOrigin ?? '0',
      cfopInternal: prod?.cfopInternal || f.defaultCfopInternal || '5102',
      cfopInterstate: prod?.cfopInterstate || f.defaultCfopInterstate || '6102',
      cfopOverride: '',
      csosn: prod?.csosn || f.defaultCsosn || '102',
      cstIcms: prod?.cstIcms || '',
      icmsRate: num(prod?.icmsRate),
      ipiCst: prod?.ipiCst || '',
      ipiRate: num(prod?.ipiRate),
      pisCst: prod?.pisCst || '49',
      pisRate: num(prod?.pisRate),
      cofinsCst: prod?.cofinsCst || '49',
      cofinsRate: num(prod?.cofinsRate),
      serviceCode: prod?.serviceCode || f.defaultServiceCode || '130501',
      nbsCode: prod?.nbsCode || '',
      issRate: prod?.issRate != null ? num(prod.issRate) : num(f.defaultIssRate, 2.0)
    };
    state.emitDraft.items.push(item);
    if (!prod) {
      state.emitDraft.expandedItemIdx = state.emitDraft.items.length - 1;
    }
    state.selectedProductForAdd = null;
    $('#emitProductSearch').value = '';
    $('#emitItemQty').value = '1';
    $('#emitItemPrice').value = '0.00';
    renderEmitItemsTable();
    recalcEmitTotals();
    $('#emitProductSearch').focus();
  }

  function buildInvoicePayload() {
    syncEmitClientFromDom();
    const d = state.emitDraft;
    const totals = recalcEmitTotals();
    const isAnon = d.model === '65' && d.anonConsumer;

    const resolvedItems = d.items.map((it) => {
      const tax = computeAutoTaxForItem(it);
      return {
        ...it,
        cfop: tax.cfop,
        csosn: tax.csosn,
        origin: tax.origin,
        serviceCode: tax.serviceCode,
        issRate: tax.issRate,
        totalPrice: Number((num(it.quantity) * num(it.unitPrice)).toFixed(2))
      };
    });

    return {
      model: d.model,
      client: isAnon ? { anonymous: true, name: 'CONSUMIDOR FINAL' } : { ...d.client },
      items: resolvedItems,
      payments: [{
        method: d.paymentMethod || '17',
        amount: totals.paid,
        change: totals.troco
      }],
      discount: totals.discount,
      freight: totals.freight,
      transport: { modFrete: d.freightMode || '9' },
      notes: $('#emitNotes').value.trim(),
      dryRun: $('#emitDryRun').checked
    };
  }

  function validateEmitPayload(payload) {
    if (!payload.items.length) {
      return 'Adicione pelo menos 1 produto ou serviço antes de continuar.';
    }
    if (!payload.client.anonymous) {
      if (!payload.client.name) {
        return 'Informe a Razão Social / Nome do cliente (ou marque Consumidor Final na NFC-e).';
      }
      if (payload.model === '55' && !onlyDigits(payload.client.cpfCnpj)) {
        return 'Para NF-e (Modelo 55), informe o CPF ou CNPJ do destinatário.';
      }
      if (payload.model === 'NFSE' && !onlyDigits(payload.client.cpfCnpj)) {
        return 'Para NFS-e Nacional, informe o CPF ou CNPJ do tomador.';
      }
    }
    return null;
  }

  async function previewCurrentInvoice() {
    const payload = buildInvoicePayload();
    const err = validateEmitPayload(payload);
    if (err) {
      showToast({ title: 'Dados incompletos', message: err, type: 'warn' });
      return;
    }

    const btn = $('#emitPreviewBtn');
    const prev = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Gerando pré-visualização...';
    try {
      const res = await api('/api/invoices/preview', { method: 'POST', body: payload });
      openHtmlPreviewModal({
        title: `Pré-visualização ${payload.model === 'NFSE' ? 'DANFSe' : 'DANFE'} (Rascunho)`,
        html: res.html || '<p>Sem HTML retornado.</p>',
        accessKey: res.accessKey || '',
        xmlPreview: res.xmlPreview || ''
      });
    } catch (e) {
      showToast({ title: 'Falha na pré-visualização', message: e.message, type: 'error' });
    } finally {
      btn.disabled = false;
      btn.innerHTML = prev;
    }
  }

  function openEmitRejectionModal({ cStat = '', message = '', model = '55' }) {
    const isIeEmitError =
      String(cStat) === '209' || /IE do emitente|Inscrição Estadual|CF-DF/i.test(String(message));

    const extraTip = isIeEmitError
      ? `<div class="alert-box alert-warn" style="margin-top:10px">
           <strong>Dica:</strong> A rejeição é da <strong>Inscrição Estadual (CF-DF) da SUA EMPRESA</strong> em Configurações — não do CPF do cliente.<br/>
           • Se você tem CF-DF/IE ativa para venda de produtos, preencha em <strong>Configurações → Inscrição Estadual (IE)</strong>.<br/>
           • Se esta nota for de <strong>serviço</strong> (impressão, cópia, arte gráfica) e você não usa CF-DF, clique em <strong>Trocar para NFS-e Nacional</strong> (não exige IE).
         </div>`
      : '';

    const footerButtons = [];
    if (isIeEmitError && model !== 'NFSE') {
      footerButtons.push({
        label: 'Trocar para NFS-e Nacional',
        className: 'btn btn-emerald-soft',
        onClick: () => {
          closeModal();
          state.emitDraft.model = 'NFSE';
          state.emitDraft.items.forEach((it) => {
            it.itemType = 'service';
            if (it.unit === 'UN') it.unit = 'SV';
          });
          renderEmitView();
          showToast({
            title: 'Modelo alterado para NFS-e Nacional',
            message: 'NFS-e de serviços não exige Inscrição Estadual.'
          });
        }
      });
    }
    if (isIeEmitError) {
      footerButtons.push({
        label: 'Abrir Configurações',
        className: 'btn btn-outline',
        onClick: () => {
          closeModal();
          navigateTo('settings');
          setTimeout(() => $('#compIe')?.focus(), 120);
        }
      });
    }
    footerButtons.push({ label: 'Fechar e Corrigir', className: 'btn btn-primary', onClick: closeModal });

    openModal({
      title: 'Rejeição / Erro na Emissão',
      bodyHtml: `
        <div class="alert-box alert-err">
          ${cStat ? `<div><strong>Código SEFAZ (cStat):</strong> ${escapeHtml(cStat)}</div>` : ''}
          <div><strong>Motivo:</strong> ${escapeHtml(message)}</div>
        </div>
        ${extraTip}
        <p class="text-muted" style="margin-top:10px">Seus dados na tela foram preservados. Ajuste o campo indicado e tente novamente.</p>
      `,
      footerButtons
    });
  }

  async function submitCurrentInvoice() {
    const payload = buildInvoicePayload();
    const err = validateEmitPayload(payload);
    if (err) {
      showToast({ title: 'Dados incompletos', message: err, type: 'warn' });
      return;
    }

    const btn = $('#emitSubmitBtn');
    const prev = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = payload.dryRun ? 'Gerando simulação local...' : 'Transmitindo para SEFAZ...';

    try {
      const res = await api('/api/invoices/emit', { method: 'POST', body: payload });
      await refreshSettings();
      if (res.ok && res.invoice) {
        openAuthorizedInvoiceModal(res.invoice);
      } else {
        openEmitRejectionModal({
          cStat: res.cStat || '',
          message: res.xMotivo || res.error || 'Nota rejeitada pela SEFAZ.',
          model: payload.model
        });
      }
    } catch (e) {
      const d = e.data || {};
      openEmitRejectionModal({
        cStat: d.cStat || '',
        message: d.xMotivo || e.message,
        model: payload.model
      });
    } finally {
      btn.disabled = false;
      btn.innerHTML = prev;
    }
  }

  function openHtmlPreviewModal({ title, html, accessKey, xmlPreview }) {
    openModal({
      title,
      size: 'xl',
      bodyHtml: `
        ${accessKey ? `<div class="mb-8 text-muted">Chave de Acesso prevista: <strong class="tabular">${escapeHtml(accessKey)}</strong></div>` : ''}
        <div class="modal-tabs">
          <button type="button" class="modal-tab active" data-ptab="danfe">Visualização Impressão</button>
          ${xmlPreview ? `<button type="button" class="modal-tab" data-ptab="xml">XML Assinado</button>` : ''}
        </div>
        <div id="previewTabDanfe">
          <iframe class="print-frame" id="previewIframe"></iframe>
        </div>
        ${xmlPreview ? `<div id="previewTabXml" class="hidden"><textarea class="input textarea mono-sm" rows="20" readonly>${escapeHtml(xmlPreview)}</textarea></div>` : ''}
      `,
      footerButtons: [
        {
          label: 'Imprimir',
          className: 'btn btn-primary',
          onClick: () => {
            const frame = $('#previewIframe');
            if (frame && frame.contentWindow) frame.contentWindow.print();
          }
        },
        { label: 'Fechar', className: 'btn btn-outline', onClick: closeModal }
      ]
    });

    const iframe = $('#previewIframe');
    if (iframe) iframe.srcdoc = html;

    $$('[data-ptab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        $$('[data-ptab]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const showXml = tab.dataset.ptab === 'xml';
        $('#previewTabDanfe').classList.toggle('hidden', showXml);
        if ($('#previewTabXml')) $('#previewTabXml').classList.toggle('hidden', !showXml);
      });
    });
  }

  function openAuthorizedInvoiceModal(inv) {
    const isSim = inv.status === 'simulated';
    const numLabel = `${inv.model === 'NFSE' ? 'NFS-e' : inv.model === '65' ? 'NFC-e' : 'NF-e'} Nº ${inv.nfseNumber || inv.number} (Série ${inv.serie || 1})`;

    openModal({
      title: isSim ? 'Nota Simulada Gerada com Sucesso' : 'Nota Fiscal Autorizada!',
      bodyHtml: `
        <div class="success-hero">
          <div class="success-hero-badge">${isSim ? 'SIMULAÇÃO LOCAL (SEM VALOR FISCAL)' : 'AUTORIZADA PELA SEFAZ'}</div>
          <h3 style="margin:6px 0 2px">${escapeHtml(numLabel)}</h3>
          <div class="text-muted">${escapeHtml(inv.clientName || 'Consumidor Final')} • <strong>${fmtMoney(inv.totalValue)}</strong></div>
          ${inv.protocol ? `<div class="text-muted mt-10">Protocolo: <strong class="tabular">${escapeHtml(inv.protocol)}</strong></div>` : ''}
        </div>
        ${inv.accessKey ? `
          <div class="success-key-box">
            <div>
              <span class="detail-k">Chave de Acesso</span>
              <span class="mono-sm">${escapeHtml(inv.accessKey)}</span>
            </div>
            <button type="button" class="btn btn-xs btn-outline" id="copyAccessKeyBtn">Copiar</button>
          </div>
        ` : ''}
        <div class="success-actions-grid">
          <button type="button" class="btn btn-primary btn-lg" id="authModalPrintBtn">Imprimir DANFE / Cupom</button>
          <button type="button" class="btn btn-emerald-soft btn-lg" id="authModalWhatsBtn">Enviar no WhatsApp (PDF)</button>
          <a class="btn btn-outline btn-lg" href="/api/invoices/${inv.id}/pdf?download=1" download>Baixar PDF</a>
          <a class="btn btn-outline btn-lg" href="/api/invoices/${inv.id}/xml" target="_blank" download>Baixar XML</a>
        </div>
      `,
      footerButtons: [
        {
          label: 'Emitir Outra Nota',
          className: 'btn btn-primary',
          onClick: () => {
            state.emitDraft = createEmptyDraft(state.emitDraft.model);
            renderEmitView();
            closeModal();
          }
        },
        { label: 'Ver no Histórico', className: 'btn btn-outline', onClick: () => { closeModal(); switchView('invoices'); } },
        { label: 'Fechar', className: 'btn btn-ghost', onClick: closeModal }
      ]
    });

    if ($('#copyAccessKeyBtn')) {
      $('#copyAccessKeyBtn').addEventListener('click', () => {
        navigator.clipboard?.writeText(inv.accessKey);
        showToast({ title: 'Chave copiada', message: inv.accessKey });
      });
    }
    $('#authModalPrintBtn').addEventListener('click', () => openInvoicePrintModal(inv.id, inv.model));
    $('#authModalWhatsBtn').addEventListener('click', () => triggerWhatsAppFlow(inv.id));
  }

  // ==================== PRINT, WHATSAPP & INVOICE ACTIONS ====================
  function openInvoicePrintModal(invoiceId, model) {
    const defaultWidth = state.settings.fiscal?.thermalWidth || '80mm';
    const isNfce = model === '65';
    const buildUrl = (w) => `/api/invoices/${invoiceId}/print-html${isNfce ? `?paperWidth=${encodeURIComponent(w)}` : ''}`;

    openModal({
      title: isNfce ? 'Imprimir Cupom NFC-e' : 'Imprimir DANFE / Documento Fiscal',
      size: 'xl',
      bodyHtml: `
        ${isNfce ? `
          <div class="header-actions-inline mb-8" style="justify-content:space-between;align-items:center">
            <span class="text-muted">Largura do Cupom Térmico:</span>
            <div class="env-switcher" id="paperWidthSwitcher">
              <button type="button" class="env-btn ${defaultWidth === '80mm' ? 'active-prod' : ''}" data-pw="80mm">80mm</button>
              <button type="button" class="env-btn ${defaultWidth === '58mm' ? 'active-prod' : ''}" data-pw="58mm">58mm</button>
            </div>
          </div>
        ` : ''}
        <iframe class="print-frame" id="invoicePrintFrame" src="${buildUrl(defaultWidth)}"></iframe>
      `,
      footerButtons: [
        {
          label: 'Imprimir na Impressora',
          className: 'btn btn-primary',
          onClick: () => {
            const fr = $('#invoicePrintFrame');
            if (fr && fr.contentWindow) fr.contentWindow.print();
          }
        },
        {
          label: 'Baixar PDF',
          className: 'btn btn-outline',
          onClick: () => window.open(`/api/invoices/${invoiceId}/pdf?download=1`, '_blank')
        },
        { label: 'Fechar', className: 'btn btn-ghost', onClick: closeModal }
      ]
    });

    if (isNfce && $('#paperWidthSwitcher')) {
      $$('#paperWidthSwitcher [data-pw]').forEach((btn) => {
        btn.addEventListener('click', () => {
          $$('#paperWidthSwitcher [data-pw]').forEach((b) => b.classList.remove('active-prod'));
          btn.classList.add('active-prod');
          $('#invoicePrintFrame').src = buildUrl(btn.dataset.pw);
        });
      });
    }
  }

  async function triggerWhatsAppFlow(invoiceId) {
    try {
      const res = await api(`/api/invoices/${invoiceId}/whatsapp`, { method: 'POST' });
      showToast({
        title: 'PDF copiado para a área de transferência!',
        message: 'No WhatsApp, pressione Ctrl+V para anexar o PDF da nota.',
        duration: 8000,
        action: {
          label: 'Abrir Pasta do PDF',
          onClick: () => api(`/api/invoices/${invoiceId}/open-folder`, { method: 'POST' }).catch(() => {})
        }
      });
      if (res.waUrl) {
        window.open(res.waUrl, '_blank');
      }
    } catch (err) {
      showToast({ title: 'Erro ao preparar WhatsApp', message: err.message, type: 'error' });
    }
  }

  // ==================== VIEW 3: HISTÓRICO & FISCAL ====================
  async function loadInvoices() {
    const params = new URLSearchParams();
    const model = $('#invFilterModel').value;
    const status = $('#invFilterStatus').value;
    const month = $('#invFilterMonth').value;
    const q = $('#invFilterSearch').value.trim();
    if (model) params.set('model', model);
    if (status) params.set('status', status);
    if (month) params.set('month', month);
    if (q) params.set('q', q);

    try {
      const data = await api(`/api/invoices?${params.toString()}`);
      const list = Array.isArray(data) ? data : (data.invoices || []);
      state.invoices = list;

      const tbody = $('#invoicesTableBody');
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Nenhuma nota encontrada com os filtros atuais.</td></tr>';
        return;
      }

      tbody.innerHTML = list.map((inv) => {
        const canCancel = inv.status === 'authorized' || inv.status === 'simulated';
        const canCce = inv.model === '55' && inv.status === 'authorized';
        return `
          <tr>
            <td>${renderModelBadge(inv.model)}</td>
            <td class="tabular">
              <strong>${escapeHtml(inv.nfseNumber || inv.number || '-')}</strong> / ${escapeHtml(inv.serie || 1)}
            </td>
            <td class="tabular">${fmtDateTime(inv.issuedAt || inv.createdAt)}</td>
            <td>
              <div><strong>${escapeHtml(inv.clientName || 'Consumidor Final')}</strong></div>
              ${inv.clientCpfCnpj ? `<div class="text-muted tabular" style="font-size:11.5px">${escapeHtml(fmtDoc(inv.clientCpfCnpj))}</div>` : ''}
            </td>
            <td class="text-right tabular"><strong>${fmtMoney(inv.totalValue)}</strong></td>
            <td>
              <div>${renderStatusBadge(inv.status, inv.environment)}</div>
              ${inv.cStat ? `<div class="text-muted tabular" style="font-size:11px">cStat ${escapeHtml(inv.cStat)}</div>` : ''}
            </td>
            <td class="text-right">
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-outline" data-inv-act="print" data-id="${inv.id}" data-model="${escapeHtml(inv.model)}">Imprimir</button>
                <button type="button" class="btn btn-xs btn-emerald-soft" data-inv-act="whatsapp" data-id="${inv.id}">WhatsApp</button>
                <button type="button" class="btn btn-xs btn-ghost" data-inv-act="pdf" data-id="${inv.id}">PDF</button>
                <button type="button" class="btn btn-xs btn-ghost" data-inv-act="xml" data-id="${inv.id}">XML</button>
                <button type="button" class="btn btn-xs btn-ghost" data-inv-act="duplicate" data-id="${inv.id}">Duplicar</button>
                ${canCce ? `<button type="button" class="btn btn-xs btn-outline" data-inv-act="cce" data-id="${inv.id}">CC-e</button>` : ''}
                ${canCancel ? `<button type="button" class="btn btn-xs btn-danger-outline" data-inv-act="cancel" data-id="${inv.id}">Cancelar</button>` : ''}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      showToast({ title: 'Erro ao carregar notas', message: err.message, type: 'error' });
    }
  }

  function openCceModal(invoiceId) {
    openModal({
      title: 'Carta de Correção Eletrônica (CC-e)',
      bodyHtml: `
        <p class="text-muted">A Carta de Correção altera informações permitidas da NF-e (mínimo 15 caracteres). Não pode alterar valores, impostos ou dados que mudem o destinatário.</p>
        <label class="field-label" for="cceTextInput">Texto da Correção *</label>
        <textarea id="cceTextInput" class="input textarea" rows="4" placeholder="Descreva claramente a correção..."></textarea>
      `,
      footerButtons: [
        { label: 'Cancelar', className: 'btn btn-outline', onClick: closeModal },
        {
          label: 'Enviar CC-e à SEFAZ',
          className: 'btn btn-primary',
          onClick: async (btn) => {
            const text = $('#cceTextInput').value.trim();
            if (text.length < 15) {
              showToast({ title: 'Texto muito curto', message: 'A correção deve ter no mínimo 15 caracteres.', type: 'warn' });
              return;
            }
            btn.disabled = true;
            btn.textContent = 'Enviando...';
            try {
              const res = await api(`/api/invoices/${invoiceId}/cce`, {
                method: 'POST',
                body: { correctionText: text }
              });
              closeModal();
              showToast({ title: 'CC-e registrada', message: res.xMotivo || 'Evento vinculado à NF-e.' });
              loadInvoices();
            } catch (err) {
              showToast({ title: 'Erro ao enviar CC-e', message: err.message, type: 'error' });
              btn.disabled = false;
              btn.textContent = 'Enviar CC-e à SEFAZ';
            }
          }
        }
      ]
    });
  }

  function openCancelInvoiceModal(invoiceId) {
    openModal({
      title: 'Cancelar Nota Fiscal',
      bodyHtml: `
        <div class="alert-box alert-err">Esta ação cancela a nota fiscal e <strong>estorna automaticamente o estoque</strong> dos itens vendidos.</div>
        <label class="field-label" for="cancelJustInput">Justificativa do Cancelamento (mínimo 15 caracteres) *</label>
        <textarea id="cancelJustInput" class="input textarea" rows="3" placeholder="Ex: Erro no preenchimento dos dados do pedido pelo cliente..."></textarea>
      `,
      footerButtons: [
        { label: 'Voltar', className: 'btn btn-outline', onClick: closeModal },
        {
          label: 'Confirmar Cancelamento',
          className: 'btn btn-danger',
          onClick: async (btn) => {
            const justification = $('#cancelJustInput').value.trim();
            if (justification.length < 15) {
              showToast({ title: 'Justificativa curta', message: 'Informe pelo menos 15 caracteres.', type: 'warn' });
              return;
            }
            btn.disabled = true;
            btn.textContent = 'Cancelando...';
            try {
              const res = await api(`/api/invoices/${invoiceId}/cancel`, {
                method: 'POST',
                body: { justification }
              });
              closeModal();
              showToast({ title: 'Nota Cancelada', message: res.xMotivo || 'Cancelamento concluído e estoque estornado.' });
              loadInvoices();
            } catch (err) {
              showToast({ title: 'Falha ao cancelar', message: err.message, type: 'error' });
              btn.disabled = false;
              btn.textContent = 'Confirmar Cancelamento';
            }
          }
        }
      ]
    });
  }

  async function openInutilizarModal() {
    openModal({
      title: 'Inutilizar Numeração de NF-e / NFC-e',
      size: 'lg',
      bodyHtml: `
        <div class="form-grid grid-4">
          <div>
            <label class="field-label" for="inutModel">Modelo</label>
            <select id="inutModel" class="input">
              <option value="55">55 - NF-e</option>
              <option value="65">65 - NFC-e</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="inutSerie">Série</label>
            <input type="number" id="inutSerie" class="input tabular" value="1" min="1" />
          </div>
          <div>
            <label class="field-label" for="inutStart">Número Inicial</label>
            <input type="number" id="inutStart" class="input tabular" min="1" />
          </div>
          <div>
            <label class="field-label" for="inutEnd">Número Final</label>
            <input type="number" id="inutEnd" class="input tabular" min="1" />
          </div>
          <div class="col-span-4">
            <label class="field-label" for="inutJust">Justificativa (mínimo 15 caracteres) *</label>
            <input type="text" id="inutJust" class="input" placeholder="Ex: Quebra de sequência numérica devido a falha operacional..." />
          </div>
        </div>
        <div class="mt-12" style="display:flex;justify-content:flex-end">
          <button type="button" class="btn btn-primary" id="submitInutBtn">Enviar Inutilização para SEFAZ</button>
        </div>
        <div class="divider-line"></div>
        <h4 style="margin:0 0 8px">Histórico de Inutilizações</h4>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Modelo</th><th>Série</th><th>Faixa</th><th>Protocolo</th><th>Status</th><th>Data</th></tr>
            </thead>
            <tbody id="inutListBody"><tr><td colspan="6" class="empty-cell">Carregando...</td></tr></tbody>
          </table>
        </div>
      `,
      footerButtons: [{ label: 'Fechar', className: 'btn btn-outline', onClick: closeModal }]
    });

    async function loadInutList() {
      try {
        const res = await api('/api/inutilizations');
        const rows = Array.isArray(res) ? res : (res.inutilizations || []);
        const tbody = $('#inutListBody');
        if (!tbody) return;
        if (!rows.length) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Nenhuma numeração inutilizada.</td></tr>';
          return;
        }
        tbody.innerHTML = rows.map((r) => `
          <tr>
            <td>${escapeHtml(r.model)}</td>
            <td class="tabular">${escapeHtml(r.serie)}</td>
            <td class="tabular">${escapeHtml(r.startNumber)} até ${escapeHtml(r.endNumber)}</td>
            <td class="tabular">${escapeHtml(r.protocol || '-')}</td>
            <td>${escapeHtml(r.xMotivo || r.cStat || '-')}</td>
            <td class="tabular">${fmtDateTime(r.createdAt)}</td>
          </tr>
        `).join('');
      } catch {}
    }

    loadInutList();

    $('#submitInutBtn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const body = {
        model: $('#inutModel').value,
        serie: num($('#inutSerie').value, 1),
        startNumber: num($('#inutStart').value, 0),
        endNumber: num($('#inutEnd').value, 0),
        justification: $('#inutJust').value.trim()
      };
      if (!body.startNumber || !body.endNumber || body.endNumber < body.startNumber) {
        showToast({ title: 'Faixa inválida', message: 'Informe número inicial e final válidos.', type: 'warn' });
        return;
      }
      if (body.justification.length < 15) {
        showToast({ title: 'Justificativa curta', message: 'Mínimo 15 caracteres.', type: 'warn' });
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Transmitindo...';
      try {
        const res = await api('/api/invoices/inutilizar', { method: 'POST', body });
        if (!res.ok) {
          showToast({
            title: 'Inutilização rejeitada',
            message: res.xMotivo || res.error || (res.cStat ? `Código SEFAZ ${res.cStat}` : 'Rejeitada pela SEFAZ.'),
            type: 'error'
          });
        } else {
          showToast({ title: 'Numeração inutilizada', message: res.xMotivo || 'Inutilização homologada.' });
        }
        loadInutList();
      } catch (err) {
        showToast({ title: 'Falha na inutilização', message: err.message, type: 'error' });
      } finally {
        btn.disabled = false;
        btn.textContent = 'Enviar Inutilização para SEFAZ';
      }
    });
  }

  // ==================== VIEW 4: PRODUTOS & ESTOQUE ====================
  async function loadProducts() {
    const q = $('#prodSearchInput').value.trim();
    const lowStock = $('#prodLowStockFilter').checked ? '1' : '0';
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (lowStock === '1') params.set('lowStock', '1');

    try {
      const data = await api(`/api/products?${params.toString()}`);
      const list = Array.isArray(data) ? data : (data.products || []);
      state.products = list;

      const tbody = $('#productsTableBody');
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">Nenhum produto encontrado.</td></tr>';
        return;
      }

      tbody.innerHTML = list.map((p) => `
        <tr>
          <td class="tabular">${escapeHtml(p.code || '-')}</td>
          <td class="tabular">${escapeHtml(p.barCode || '-')}</td>
          <td>
            <div>
              <strong>${escapeHtml(p.name)}</strong>
              ${p.itemType === 'service' ? '<span class="badge badge-blue" style="margin-left:6px">Serviço</span>' : ''}
              ${p.active === 0 ? '<span class="badge badge-slate" style="margin-left:6px">Inativo</span>' : ''}
            </div>
          </td>
          <td class="tabular">${escapeHtml(p.itemType === 'service' ? (p.serviceCode || '-') : (p.ncm || '-'))}</td>
          <td class="text-right tabular">${fmtMoney(p.costPrice)}</td>
          <td class="text-right tabular">${num(p.profitPercent).toFixed(1)}%</td>
          <td class="text-right tabular"><strong>${fmtMoney(p.sellingPrice)}</strong></td>
          <td class="text-center">${renderStockBadge(p)}</td>
          <td class="text-right">
            <div class="row-actions">
              ${p.itemType !== 'service' ? `<button type="button" class="btn btn-xs btn-emerald-soft" data-prod-act="stock" data-id="${p.id}">Estoque</button>` : ''}
              <button type="button" class="btn btn-xs btn-outline" data-prod-act="edit" data-id="${p.id}">Editar</button>
              <button type="button" class="btn btn-xs btn-danger-outline" data-prod-act="delete" data-id="${p.id}">Excluir</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      showToast({ title: 'Erro ao carregar produtos', message: err.message, type: 'error' });
    }
  }

  function openProductModal(prod = null) {
    const f = state.settings.fiscal || {};
    const p = prod || {
      code: '', barCode: '', name: '', itemType: 'product', unit: 'UN',
      costPrice: 0, profitPercent: 0, sellingPrice: 0,
      stock: 0, minStock: 0, trackStock: 1, active: 1,
      ncm: '', cest: '', origin: f.defaultOrigin || '0',
      cfopInternal: f.defaultCfopInternal || '5102',
      cfopInterstate: f.defaultCfopInterstate || '6102',
      csosn: f.defaultCsosn || '102',
      cstIcms: '', icmsRate: 0, ipiCst: '', ipiRate: 0,
      pisCst: '49', pisRate: 0, cofinsCst: '49', cofinsRate: 0,
      serviceCode: f.defaultServiceCode || '130501', nbsCode: '', issRate: num(f.defaultIssRate, 2.0)
    };

    openModal({
      title: prod ? `Editar Produto: ${p.name}` : 'Novo Produto / Serviço',
      size: 'lg',
      bodyHtml: `
        <div class="modal-tabs">
          <button type="button" class="modal-tab active" data-ptab="geral">Dados Gerais &amp; Preço</button>
          <button type="button" class="modal-tab" data-ptab="estoque">Controle de Estoque</button>
          <button type="button" class="modal-tab" data-ptab="fiscal">Fiscal Simplificado (Simples/Normal)</button>
        </div>

        <div id="prodTabGeral">
          <div class="form-grid grid-4">
            <div>
              <label class="field-label" for="pmCode">Código Interno</label>
              <input type="text" id="pmCode" class="input tabular" value="${escapeHtml(p.code)}" />
            </div>
            <div>
              <label class="field-label" for="pmBarCode">Código de Barras (EAN/GTIN)</label>
              <input type="text" id="pmBarCode" class="input tabular" value="${escapeHtml(p.barCode)}" placeholder="SEM GTIN" />
            </div>
            <div>
              <label class="field-label" for="pmType">Tipo</label>
              <select id="pmType" class="input">
                <option value="product" ${p.itemType !== 'service' ? 'selected' : ''}>Produto</option>
                <option value="service" ${p.itemType === 'service' ? 'selected' : ''}>Serviço</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="pmUnit">Unidade</label>
              <select id="pmUnit" class="input">
                ${['UN', 'KG', 'CX', 'PC', 'M2', 'LT', 'SV', 'HR'].map((u) => `<option value="${u}" ${p.unit === u ? 'selected' : ''}>${u}</option>`).join('')}
              </select>
            </div>
            <div class="col-span-4">
              <label class="field-label" for="pmName">Nome / Descrição *</label>
              <input type="text" id="pmName" class="input" value="${escapeHtml(p.name)}" />
            </div>
            <div>
              <label class="field-label" for="pmCost">Preço de Custo (R$)</label>
              <input type="number" id="pmCost" class="input tabular" value="${num(p.costPrice).toFixed(2)}" min="0" step="0.01" />
            </div>
            <div>
              <label class="field-label" for="pmMargin">Margem de Lucro (%)</label>
              <input type="number" id="pmMargin" class="input tabular" value="${num(p.profitPercent).toFixed(2)}" step="0.01" />
            </div>
            <div>
              <label class="field-label" for="pmSell">Preço de Venda (R$) *</label>
              <input type="number" id="pmSell" class="input tabular" value="${num(p.sellingPrice).toFixed(2)}" min="0" step="0.01" />
            </div>
            <div class="align-end">
              <label class="checkbox-inline mb-8">
                <input type="checkbox" id="pmActive" ${p.active !== 0 ? 'checked' : ''} />
                <span>Produto Ativo</span>
              </label>
            </div>
          </div>
        </div>

        <div id="prodTabEstoque" class="hidden">
          <div class="form-grid grid-3">
            <div>
              <label class="field-label" for="pmStock">${prod ? 'Estoque Atual' : 'Estoque Inicial'}</label>
              <input type="number" id="pmStock" class="input tabular" value="${num(p.stock)}" step="any" ${prod ? 'readonly title="Use o botão Estoque na tabela para registrar movimentações auditadas"' : ''} />
            </div>
            <div>
              <label class="field-label" for="pmMinStock">Estoque Mínimo (Alerta)</label>
              <input type="number" id="pmMinStock" class="input tabular" value="${num(p.minStock)}" min="0" step="any" />
            </div>
            <div class="align-end">
              <label class="checkbox-inline mb-8">
                <input type="checkbox" id="pmTrackStock" ${p.trackStock !== 0 ? 'checked' : ''} />
                <span>Controlar Estoque automaticamente</span>
              </label>
            </div>
          </div>
          ${prod ? '<p class="text-muted mt-10">Dica: Para dar Entrada, Saída ou Ajuste no estoque deste produto com histórico de auditoria, use o botão <strong>Estoque</strong> na listagem.</p>' : ''}
        </div>

        <div id="prodTabFiscal" class="hidden">
          <div class="form-grid grid-4">
            <div>
              <label class="field-label" for="pmNcm">NCM (8 dígitos)</label>
              <input type="text" id="pmNcm" class="input tabular" value="${escapeHtml(p.ncm)}" maxlength="8" placeholder="Ex: 84713019" />
            </div>
            <div>
              <label class="field-label" for="pmCest">CEST</label>
              <input type="text" id="pmCest" class="input tabular" value="${escapeHtml(p.cest)}" maxlength="7" />
            </div>
            <div>
              <label class="field-label" for="pmOrigin">Origem</label>
              <select id="pmOrigin" class="input">
                ${['0','1','2','3','4','5','6','7','8'].map((o) => `<option value="${o}" ${String(p.origin ?? '0') === o ? 'selected' : ''}>${o}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="field-label" for="pmCsosn">CSOSN (Simples/MEI)</label>
              <select id="pmCsosn" class="input">
                ${['102','101','103','300','400','500','900'].map((c) => `<option value="${c}" ${String(p.csosn || '102') === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="field-label" for="pmCfopIn">CFOP Interno</label>
              <input type="text" id="pmCfopIn" class="input tabular" value="${escapeHtml(p.cfopInternal || '5102')}" maxlength="4" />
            </div>
            <div>
              <label class="field-label" for="pmCfopOut">CFOP Interestadual</label>
              <input type="text" id="pmCfopOut" class="input tabular" value="${escapeHtml(p.cfopInterstate || '6102')}" maxlength="4" />
            </div>
            <div>
              <label class="field-label" for="pmCstIcms">CST ICMS (Reg. Normal)</label>
              <input type="text" id="pmCstIcms" class="input tabular" value="${escapeHtml(p.cstIcms)}" maxlength="3" placeholder="00, 20, 40, 60" />
            </div>
            <div>
              <label class="field-label" for="pmIcmsRate">Alíquota ICMS (%)</label>
              <input type="number" id="pmIcmsRate" class="input tabular" value="${num(p.icmsRate)}" step="0.01" />
            </div>
            <div>
              <label class="field-label" for="pmIpiCst">CST IPI</label>
              <input type="text" id="pmIpiCst" class="input tabular" value="${escapeHtml(p.ipiCst)}" maxlength="2" />
            </div>
            <div>
              <label class="field-label" for="pmIpiRate">Alíquota IPI (%)</label>
              <input type="number" id="pmIpiRate" class="input tabular" value="${num(p.ipiRate)}" step="0.01" />
            </div>
            <div>
              <label class="field-label" for="pmPisCst">CST PIS / Alíq (%)</label>
              <div class="input-split">
                <input type="text" id="pmPisCst" class="input tabular w-70" value="${escapeHtml(p.pisCst || '49')}" maxlength="2" />
                <input type="number" id="pmPisRate" class="input tabular" value="${num(p.pisRate)}" step="0.01" />
              </div>
            </div>
            <div>
              <label class="field-label" for="pmCofinsCst">CST COFINS / Alíq (%)</label>
              <div class="input-split">
                <input type="text" id="pmCofinsCst" class="input tabular w-70" value="${escapeHtml(p.cofinsCst || '49')}" maxlength="2" />
                <input type="number" id="pmCofinsRate" class="input tabular" value="${num(p.cofinsRate)}" step="0.01" />
              </div>
            </div>
            <div>
              <label class="field-label" for="pmServiceCode">cTribNac (Serviço NFS-e)</label>
              <input type="text" id="pmServiceCode" class="input tabular" value="${escapeHtml(p.serviceCode || '')}" maxlength="6" />
            </div>
            <div>
              <label class="field-label" for="pmNbsCode">Código NBS</label>
              <input type="text" id="pmNbsCode" class="input tabular" value="${escapeHtml(p.nbsCode || '')}" />
            </div>
            <div>
              <label class="field-label" for="pmIssRate">Alíquota ISS (%)</label>
              <input type="number" id="pmIssRate" class="input tabular" value="${num(p.issRate)}" step="0.01" />
            </div>
          </div>
        </div>
      `,
      footerButtons: [
        { label: 'Cancelar', className: 'btn btn-outline', onClick: closeModal },
        {
          label: prod ? 'Salvar Alterações' : 'Cadastrar Produto',
          className: 'btn btn-primary',
          onClick: async (btn) => {
            const name = $('#pmName').value.trim();
            if (!name) {
              showToast({ title: 'Campo obrigatório', message: 'Informe a descrição do produto.', type: 'warn' });
              return;
            }
            const body = {
              code: $('#pmCode').value.trim(),
              barCode: $('#pmBarCode').value.trim(),
              name,
              itemType: $('#pmType').value,
              unit: $('#pmUnit').value,
              costPrice: num($('#pmCost').value),
              profitPercent: num($('#pmMargin').value),
              sellingPrice: num($('#pmSell').value),
              stock: num($('#pmStock').value),
              minStock: num($('#pmMinStock').value),
              trackStock: $('#pmTrackStock').checked ? 1 : 0,
              active: $('#pmActive').checked ? 1 : 0,
              ncm: onlyDigits($('#pmNcm').value),
              cest: onlyDigits($('#pmCest').value),
              origin: $('#pmOrigin').value,
              cfopInternal: onlyDigits($('#pmCfopIn').value) || '5102',
              cfopInterstate: onlyDigits($('#pmCfopOut').value) || '6102',
              csosn: $('#pmCsosn').value,
              cstIcms: $('#pmCstIcms').value.trim(),
              icmsRate: num($('#pmIcmsRate').value),
              ipiCst: $('#pmIpiCst').value.trim(),
              ipiRate: num($('#pmIpiRate').value),
              pisCst: $('#pmPisCst').value.trim(),
              pisRate: num($('#pmPisRate').value),
              cofinsCst: $('#pmCofinsCst').value.trim(),
              cofinsRate: num($('#pmCofinsRate').value),
              serviceCode: onlyDigits($('#pmServiceCode').value),
              nbsCode: onlyDigits($('#pmNbsCode').value),
              issRate: num($('#pmIssRate').value)
            };

            btn.disabled = true;
            btn.textContent = 'Salvando...';
            try {
              if (prod) {
                await api(`/api/products/${prod.id}`, { method: 'PUT', body });
              } else {
                await api('/api/products', { method: 'POST', body });
              }
              closeModal();
              showToast({ title: 'Produto salvo', message: name });
              loadProducts();
            } catch (err) {
              showToast({ title: 'Erro ao salvar produto', message: err.message, type: 'error' });
              btn.disabled = false;
              btn.textContent = prod ? 'Salvar Alterações' : 'Cadastrar Produto';
            }
          }
        }
      ]
    });

    // Modal tabs
    $$('[data-ptab]').forEach((t) => {
      t.addEventListener('click', () => {
        $$('[data-ptab]').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        $('#prodTabGeral').classList.toggle('hidden', t.dataset.ptab !== 'geral');
        $('#prodTabEstoque').classList.toggle('hidden', t.dataset.ptab !== 'estoque');
        $('#prodTabFiscal').classList.toggle('hidden', t.dataset.ptab !== 'fiscal');
      });
    });

    // Live bidirectional margin <-> selling price
    const costEl = $('#pmCost');
    const marginEl = $('#pmMargin');
    const sellEl = $('#pmSell');

    function recalcFromCostOrMargin() {
      const c = num(costEl.value);
      const m = num(marginEl.value);
      if (c > 0) {
        sellEl.value = (c * (1 + m / 100)).toFixed(2);
      }
    }

    function recalcMarginFromSell() {
      const c = num(costEl.value);
      const s = num(sellEl.value);
      if (c > 0) {
        marginEl.value = (((s - c) / c) * 100).toFixed(2);
      }
    }

    costEl.addEventListener('input', recalcFromCostOrMargin);
    marginEl.addEventListener('input', recalcFromCostOrMargin);
    sellEl.addEventListener('input', recalcMarginFromSell);
  }

  async function openStockMovementModal(prod) {
    openModal({
      title: `Controle de Estoque — ${prod.name}`,
      size: 'lg',
      bodyHtml: `
        <div class="alert-box alert-info" style="display:flex;justify-content:space-between;align-items:center">
          <span>Estoque Atual: <strong class="tabular" id="smCurrentStock">${fmtQty(prod.stock)} ${escapeHtml(prod.unit || 'UN')}</strong></span>
          <span>Mínimo Alerta: <strong class="tabular">${fmtQty(prod.minStock)} ${escapeHtml(prod.unit || 'UN')}</strong></span>
        </div>
        <div class="form-grid grid-4">
          <div>
            <label class="field-label" for="smType">Tipo de Movimentação</label>
            <select id="smType" class="input">
              <option value="IN">Entrada (+)</option>
              <option value="OUT">Saída (-)</option>
              <option value="ADJUST">Ajuste de Inventário (=)</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="smQty">Quantidade</label>
            <input type="number" id="smQty" class="input tabular" value="1" min="0" step="any" />
          </div>
          <div class="col-span-2">
            <label class="field-label" for="smReason">Motivo / Observação</label>
            <input type="text" id="smReason" class="input" placeholder="Ex: Compra fornecedor NF 450, Balanço..." />
          </div>
        </div>
        <div class="mt-10" style="display:flex;justify-content:flex-end">
          <button type="button" class="btn btn-primary" id="smSubmitBtn">Registrar Movimentação</button>
        </div>
        <div class="divider-line"></div>
        <h4 style="margin:0 0 8px">Histórico de Movimentações</h4>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Data</th><th>Tipo</th><th class="text-right">Qtd</th><th class="text-right">Anterior</th><th class="text-right">Novo</th><th>Motivo</th></tr>
            </thead>
            <tbody id="smHistoryBody"><tr><td colspan="6" class="empty-cell">Carregando histórico...</td></tr></tbody>
          </table>
        </div>
      `,
      footerButtons: [{ label: 'Fechar', className: 'btn btn-outline', onClick: closeModal }]
    });

    const typeLabels = {
      IN: ['Entrada', 'badge-emerald'],
      OUT: ['Saída', 'badge-amber'],
      ADJUST: ['Ajuste', 'badge-blue'],
      SALE: ['Venda NF', 'badge-slate'],
      CANCEL_REVERT: ['Estorno Canc.', 'badge-emerald']
    };

    async function loadMovements() {
      try {
        const res = await api(`/api/products/${prod.id}/stock-movements`);
        const rows = Array.isArray(res) ? res : (res.movements || []);
        const tbody = $('#smHistoryBody');
        if (!tbody) return;
        if (!rows.length) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Nenhuma movimentação registrada ainda.</td></tr>';
          return;
        }
        tbody.innerHTML = rows.map((m) => {
          const [lbl, cls] = typeLabels[m.type] || [m.type, 'badge-slate'];
          return `
            <tr>
              <td class="tabular">${fmtDateTime(m.createdAt)}</td>
              <td><span class="badge ${cls}">${escapeHtml(lbl)}</span></td>
              <td class="text-right tabular">${fmtQty(m.quantity)}</td>
              <td class="text-right tabular">${fmtQty(m.previousStock)}</td>
              <td class="text-right tabular"><strong>${fmtQty(m.newStock)}</strong></td>
              <td>${escapeHtml(m.reason || '-')}</td>
            </tr>
          `;
        }).join('');
      } catch {}
    }

    loadMovements();

    $('#smSubmitBtn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const type = $('#smType').value;
      const quantity = num($('#smQty').value, -1);
      const reason = $('#smReason').value.trim();
      if (quantity < 0 || (type !== 'ADJUST' && quantity <= 0)) {
        showToast({ title: 'Quantidade inválida', message: 'Informe uma quantidade válida.', type: 'warn' });
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Salvando...';
      try {
        const res = await api(`/api/products/${prod.id}/stock`, {
          method: 'POST',
          body: { type, quantity, reason }
        });
        const newStk = res.product?.stock ?? res.newStock ?? prod.stock;
        $('#smCurrentStock').textContent = `${fmtQty(newStk)} ${prod.unit || 'UN'}`;
        $('#smReason').value = '';
        showToast({ title: 'Estoque atualizado', message: `Novo saldo: ${fmtQty(newStk)}` });
        loadMovements();
        loadProducts();
      } catch (err) {
        showToast({ title: 'Erro ao movimentar estoque', message: err.message, type: 'error' });
      } finally {
        btn.disabled = false;
        btn.textContent = 'Registrar Movimentação';
      }
    });
  }

  // ==================== VIEW 5: CLIENTES ====================
  async function loadClients() {
    const q = $('#clientSearchInput').value.trim();
    const params = new URLSearchParams();
    if (q) params.set('q', q);

    try {
      const data = await api(`/api/clients?${params.toString()}`);
      const list = Array.isArray(data) ? data : (data.clients || []);
      state.clients = list;

      const tbody = $('#clientsTableBody');
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Nenhum cliente cadastrado.</td></tr>';
        return;
      }

      tbody.innerHTML = list.map((c) => `
        <tr>
          <td><span class="badge ${c.personType === 'PF' ? 'badge-blue' : 'badge-slate'}">${escapeHtml(c.personType || 'PJ')}</span></td>
          <td class="tabular">${escapeHtml(fmtDoc(c.cpfCnpj))}</td>
          <td>
            <div><strong>${escapeHtml(c.name)}</strong></div>
            ${c.tradeName ? `<div class="text-muted" style="font-size:11.5px">${escapeHtml(c.tradeName)}</div>` : ''}
          </td>
          <td>${escapeHtml([c.city, c.state].filter(Boolean).join(' / ') || '-')}</td>
          <td class="tabular">${escapeHtml(c.phone || '-')}</td>
          <td>${escapeHtml(c.email || '-')}</td>
          <td class="text-right">
            <div class="row-actions">
              <button type="button" class="btn btn-xs btn-emerald-soft" data-cli-act="emit" data-id="${c.id}">Emitir Nota</button>
              <button type="button" class="btn btn-xs btn-outline" data-cli-act="edit" data-id="${c.id}">Editar</button>
              <button type="button" class="btn btn-xs btn-danger-outline" data-cli-act="delete" data-id="${c.id}">Excluir</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      showToast({ title: 'Erro ao carregar clientes', message: err.message, type: 'error' });
    }
  }

  function openClientModal(cli = null) {
    const c = cli || {
      personType: 'PJ', cpfCnpj: '', name: '', tradeName: '',
      ieIndicator: '9', ie: '', phone: '', email: '',
      zipCode: '', street: '', number: '', complement: '',
      neighborhood: '', city: '', cityCode: '', state: '', stateCode: '', notes: ''
    };

    openModal({
      title: cli ? `Editar Cliente: ${c.name}` : 'Novo Cliente',
      size: 'lg',
      bodyHtml: `
        <div class="form-grid grid-4">
          <div>
            <label class="field-label" for="cmType">Tipo Pessoa</label>
            <select id="cmType" class="input">
              <option value="PJ" ${c.personType !== 'PF' ? 'selected' : ''}>Pessoa Jurídica (CNPJ)</option>
              <option value="PF" ${c.personType === 'PF' ? 'selected' : ''}>Pessoa Física (CPF)</option>
            </select>
          </div>
          <div class="col-span-2">
            <label class="field-label" for="cmDoc">CPF / CNPJ *</label>
            <div class="input-group">
              <input type="text" id="cmDoc" class="input tabular" placeholder="CPF ou CNPJ" value="${escapeHtml(fmtDoc(c.cpfCnpj))}" maxlength="18" />
              <button type="button" class="btn btn-sm btn-emerald-soft" id="cmLookupCnpjBtn">Buscar CPF/CNPJ</button>
            </div>
          </div>
          <div>
            <label class="field-label" for="cmIeInd">Indicador IE</label>
            <select id="cmIeInd" class="input">
              <option value="9" ${c.ieIndicator === '9' ? 'selected' : ''}>9 - Não Contribuinte</option>
              <option value="1" ${c.ieIndicator === '1' ? 'selected' : ''}>1 - Contribuinte ICMS</option>
              <option value="2" ${c.ieIndicator === '2' ? 'selected' : ''}>2 - Contribuinte Isento</option>
            </select>
          </div>

          <div class="col-span-2">
            <label class="field-label" for="cmName">Razão Social / Nome Completo *</label>
            <input type="text" id="cmName" class="input" value="${escapeHtml(c.name)}" />
          </div>
          <div>
            <label class="field-label" for="cmTradeName">Nome Fantasia</label>
            <input type="text" id="cmTradeName" class="input" value="${escapeHtml(c.tradeName)}" />
          </div>
          <div>
            <label class="field-label" for="cmIe">Inscrição Estadual</label>
            <input type="text" id="cmIe" class="input tabular" value="${escapeHtml(c.ie)}" />
          </div>

          <div>
            <label class="field-label" for="cmPhone">Telefone / WhatsApp</label>
            <input type="text" id="cmPhone" class="input tabular" value="${escapeHtml(c.phone)}" />
          </div>
          <div class="col-span-3">
            <label class="field-label" for="cmEmail">E-mail</label>
            <input type="email" id="cmEmail" class="input" value="${escapeHtml(c.email)}" />
          </div>

          <div>
            <label class="field-label" for="cmCep">CEP</label>
            <div class="input-group">
              <input type="text" id="cmCep" class="input tabular" value="${escapeHtml(fmtCep(c.zipCode))}" maxlength="9" />
              <button type="button" class="btn btn-sm btn-outline" id="cmLookupCepBtn">CEP</button>
            </div>
          </div>
          <div class="col-span-2">
            <label class="field-label" for="cmStreet">Logradouro</label>
            <input type="text" id="cmStreet" class="input" value="${escapeHtml(c.street)}" />
          </div>
          <div>
            <label class="field-label" for="cmNumber">Número</label>
            <input type="text" id="cmNumber" class="input" value="${escapeHtml(c.number)}" />
          </div>

          <div>
            <label class="field-label" for="cmComp">Complemento</label>
            <input type="text" id="cmComp" class="input" value="${escapeHtml(c.complement)}" />
          </div>
          <div>
            <label class="field-label" for="cmNeigh">Bairro</label>
            <input type="text" id="cmNeigh" class="input" value="${escapeHtml(c.neighborhood)}" />
          </div>
          <div>
            <label class="field-label" for="cmCity">Município / IBGE</label>
            <div class="input-split">
              <input type="text" id="cmCity" class="input" value="${escapeHtml(c.city)}" />
              <input type="text" id="cmCityCode" class="input tabular w-95" value="${escapeHtml(c.cityCode)}" maxlength="7" placeholder="IBGE" />
            </div>
          </div>
          <div>
            <label class="field-label" for="cmState">UF / Cód. UF</label>
            <div class="input-split">
              <input type="text" id="cmState" class="input uppercase w-70" value="${escapeHtml(c.state)}" maxlength="2" />
              <input type="text" id="cmStateCode" class="input tabular" value="${escapeHtml(c.stateCode)}" maxlength="2" />
            </div>
          </div>

          <div class="col-span-4">
            <label class="field-label" for="cmNotes">Observações</label>
            <input type="text" id="cmNotes" class="input" value="${escapeHtml(c.notes)}" />
          </div>
        </div>
      `,
      footerButtons: [
        { label: 'Cancelar', className: 'btn btn-outline', onClick: closeModal },
        {
          label: cli ? 'Salvar Cliente' : 'Cadastrar Cliente',
          className: 'btn btn-primary',
          onClick: async (btn) => {
            const name = $('#cmName').value.trim();
            const cpfCnpj = onlyDigits($('#cmDoc').value);
            if (!name || !cpfCnpj) {
              showToast({ title: 'Dados obrigatórios', message: 'Informe CPF/CNPJ e Nome/Razão Social.', type: 'warn' });
              return;
            }
            const uf = $('#cmState').value.trim().toUpperCase();
            const isPfSave = $('#cmType').value === 'PF' || cpfCnpj.length === 11;
            const body = {
              personType: isPfSave ? 'PF' : $('#cmType').value,
              cpfCnpj,
              name,
              tradeName: $('#cmTradeName').value.trim(),
              ieIndicator: isPfSave ? '9' : $('#cmIeInd').value,
              ie: isPfSave ? '' : $('#cmIe').value.trim(),
              phone: $('#cmPhone').value.trim(),
              email: $('#cmEmail').value.trim(),
              zipCode: onlyDigits($('#cmCep').value),
              street: $('#cmStreet').value.trim(),
              number: $('#cmNumber').value.trim(),
              complement: $('#cmComp').value.trim(),
              neighborhood: $('#cmNeigh').value.trim(),
              city: $('#cmCity').value.trim(),
              cityCode: onlyDigits($('#cmCityCode').value),
              state: uf,
              stateCode: onlyDigits($('#cmStateCode').value) || UF_CODES[uf] || '',
              notes: $('#cmNotes').value.trim()
            };

            btn.disabled = true;
            btn.textContent = 'Salvando...';
            try {
              if (cli) await api(`/api/clients/${cli.id}`, { method: 'PUT', body });
              else await api('/api/clients', { method: 'POST', body });
              closeModal();
              showToast({ title: 'Cliente salvo', message: name });
              loadClients();
            } catch (err) {
              showToast({ title: 'Erro ao salvar cliente', message: err.message, type: 'error' });
              btn.disabled = false;
              btn.textContent = cli ? 'Salvar Cliente' : 'Cadastrar Cliente';
            }
          }
        }
      ]
    });

    let lastModalDocLooked = onlyDigits(c.cpfCnpj);
    let lastModalCepLooked = onlyDigits(c.zipCode);
    let modalCpfTimer = null;

    function updateModalIeFieldState(isPf) {
      const ieInd = $('#cmIeInd');
      const ie = $('#cmIe');
      if (ieInd) {
        if (isPf) ieInd.value = '9';
        ieInd.disabled = Boolean(isPf);
      }
      if (ie) {
        if (isPf) ie.value = '';
        ie.disabled = Boolean(isPf);
        ie.placeholder = isPf ? 'Não exigida para CPF' : '';
      }
    }

    updateModalIeFieldState(c.personType === 'PF' || onlyDigits(c.cpfCnpj).length === 11);
    $('#cmType').addEventListener('change', () => {
      updateModalIeFieldState($('#cmType').value === 'PF');
    });

    async function lookupModalDoc(silentIfIncomplete = false) {
      const docEl = $('#cmDoc');
      if (!docEl) return;
      const digits = onlyDigits(docEl.value);
      if (digits.length !== 11 && digits.length !== 14) {
        if (!silentIfIncomplete) {
          showToast({
            title: 'Documento incompleto',
            message: 'Digite 11 dígitos (CPF) ou 14 dígitos (CNPJ).',
            type: 'warn'
          });
        }
        return;
      }
      lastModalDocLooked = digits;
      const btn = $('#cmLookupCnpjBtn');
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Buscando...';
      try {
        const d = await api(`/api/lookup/document/${digits}`);
        if (d.type === 'PF') {
          $('#cmType').value = 'PF';
          $('#cmDoc').value = fmtDoc(digits);
          updateModalIeFieldState(true);
          if (d.foundLocally && d.client) {
            const existing = d.client;
            if (!cli || existing.id !== cli.id) {
              if (existing.name && !$('#cmName').value.trim()) $('#cmName').value = existing.name;
              if (existing.phone && !$('#cmPhone').value.trim()) $('#cmPhone').value = existing.phone;
              if (existing.email && !$('#cmEmail').value.trim()) $('#cmEmail').value = existing.email;
              if (existing.zipCode && !$('#cmCep').value.trim()) $('#cmCep').value = fmtCep(existing.zipCode);
              if (existing.street && !$('#cmStreet').value.trim()) $('#cmStreet').value = existing.street;
              if (existing.number && !$('#cmNumber').value.trim()) $('#cmNumber').value = existing.number;
              if (existing.neighborhood && !$('#cmNeigh').value.trim()) $('#cmNeigh').value = existing.neighborhood;
              if (existing.city && !$('#cmCity').value.trim()) $('#cmCity').value = existing.city;
              if (existing.cityCode && !$('#cmCityCode').value.trim()) $('#cmCityCode').value = existing.cityCode;
              if (existing.state && !$('#cmState').value.trim()) {
                $('#cmState').value = existing.state.toUpperCase();
                $('#cmStateCode').value = existing.stateCode || UF_CODES[existing.state.toUpperCase()] || '';
              }
              showToast({
                title: 'CPF já cadastrado',
                message: existing.name || fmtDoc(digits),
                type: 'warn'
              });
            } else {
              showToast({ title: 'CPF válido (Pessoa Física)', message: fmtDoc(digits) });
            }
          } else {
            if (!$('#cmName').value.trim() && !silentIfIncomplete) $('#cmName').focus();
            showToast({
              title: 'CPF válido (Pessoa Física)',
              message: 'Informe o Nome Completo e o CEP para preencher o endereço automaticamente.',
              duration: 5500
            });
          }
          return;
        }

        $('#cmType').value = 'PJ';
        $('#cmDoc').value = fmtDoc(digits);
        updateModalIeFieldState(false);
        if (d.companyName || d.name) $('#cmName').value = d.companyName || d.name;
        if (d.tradeName) $('#cmTradeName').value = d.tradeName;
        if (d.zipCode) $('#cmCep').value = fmtCep(d.zipCode);
        if (d.street) $('#cmStreet').value = d.street;
        if (d.number) $('#cmNumber').value = d.number;
        if (d.complement) $('#cmComp').value = d.complement;
        if (d.neighborhood) $('#cmNeigh').value = d.neighborhood;
        if (d.city) $('#cmCity').value = d.city;
        if (d.cityCode) $('#cmCityCode').value = d.cityCode;
        if (d.state) {
          $('#cmState').value = d.state.toUpperCase();
          $('#cmStateCode').value = d.stateCode || UF_CODES[d.state.toUpperCase()] || '';
        }
        if (d.phone) $('#cmPhone').value = d.phone;
        if (d.email) $('#cmEmail').value = d.email;
        if (d.ie) {
          $('#cmIe').value = d.ie;
          $('#cmIeInd').value = '1';
        }
        showToast({ title: 'CNPJ carregado', message: $('#cmName').value });
      } catch (err) {
        showToast({
          title: digits.length === 11 ? 'CPF inválido' : 'Consulta falhou',
          message: err.message,
          type: 'error'
        });
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    }

    async function lookupModalCep(silentIfInvalid = false) {
      const cepEl = $('#cmCep');
      if (!cepEl) return;
      const digits = onlyDigits(cepEl.value);
      if (digits.length !== 8) {
        if (!silentIfInvalid) {
          showToast({ title: 'CEP inválido', message: 'Digite os 8 dígitos do CEP.', type: 'warn' });
        }
        return;
      }
      lastModalCepLooked = digits;
      try {
        const d = await api(`/api/lookup/cep/${digits}`);
        $('#cmCep').value = fmtCep(digits);
        if (d.street) $('#cmStreet').value = d.street;
        if (d.neighborhood) $('#cmNeigh').value = d.neighborhood;
        if (d.city) $('#cmCity').value = d.city;
        if (d.cityCode) $('#cmCityCode').value = d.cityCode;
        if (d.state) {
          $('#cmState').value = d.state.toUpperCase();
          $('#cmStateCode').value = d.stateCode || UF_CODES[d.state.toUpperCase()] || '';
        }
      } catch (err) {
        if (!silentIfInvalid) {
          showToast({ title: 'CEP não encontrado', message: err.message, type: 'error' });
        }
      }
    }

    $('#cmLookupCnpjBtn').addEventListener('click', () => {
      clearTimeout(modalCpfTimer);
      lookupModalDoc(false);
    });
    $('#cmDoc').addEventListener('input', (e) => {
      clearTimeout(modalCpfTimer);
      const digits = onlyDigits(e.target.value);
      if (digits.length === 11) {
        $('#cmType').value = 'PF';
        updateModalIeFieldState(true);
      } else if (digits.length > 11) {
        $('#cmType').value = 'PJ';
        updateModalIeFieldState(false);
      }
      if (digits.length === 14 && digits !== lastModalDocLooked) {
        lookupModalDoc(true);
      } else if (digits.length === 11 && digits !== lastModalDocLooked) {
        modalCpfTimer = setTimeout(() => {
          if ($('#cmDoc') && onlyDigits($('#cmDoc').value).length === 11) {
            lookupModalDoc(true);
          }
        }, 700);
      }
    });
    $('#cmDoc').addEventListener('blur', () => {
      clearTimeout(modalCpfTimer);
      const digits = onlyDigits($('#cmDoc')?.value);
      if (digits.length === 11 && digits !== lastModalDocLooked) {
        lookupModalDoc(true);
      }
    });

    $('#cmLookupCepBtn').addEventListener('click', () => lookupModalCep(false));
    $('#cmCep').addEventListener('input', (e) => {
      const digits = onlyDigits(e.target.value);
      if (digits.length === 8 && digits !== lastModalCepLooked) {
        lookupModalCep(true);
      }
    });
  }

  // ==================== VIEW 6: CONFIGURAÇÕES ====================
  async function loadSettingsView() {
    await Promise.all([refreshSettings(), loadPrinters()]);
    populateSettingsForm();
  }

  async function loadPrinters() {
    try {
      const res = await api('/api/printers');
      state.printers = {
        printers: res.printers || [],
        defaultPrinter: res.defaultPrinter || ''
      };
      populatePrinterSelects();
    } catch {}
  }

  function populatePrinterSelects() {
    const printers = state.printers.printers || [];
    const def = state.printers.defaultPrinter || '';
    const f = state.settings.fiscal || {};

    const buildOpts = (selected) => {
      const opts = ['<option value="">Padrão do Windows</option>'];
      for (const p of printers) {
        const sel = p === selected ? 'selected' : '';
        opts.push(`<option value="${escapeHtml(p)}" ${sel}>${escapeHtml(p)}${p === def ? ' (Padrão)' : ''}</option>`);
      }
      if (selected && !printers.includes(selected)) {
        opts.push(`<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`);
      }
      return opts.join('');
    };

    $('#fiscPrinterA4').innerHTML = buildOpts(f.printerA4 || '');
    $('#fiscPrinterThermal').innerHTML = buildOpts(f.printerThermal || '');
  }

  function populateSettingsForm() {
    const { company = {}, fiscal = {}, certificate = {} } = state.settings;

    // Cert card
    const certBadge = $('#settingsCertStatusBadge');
    const certDetails = $('#settingsCertDetails');
    if (certificate.configured) {
      certBadge.className = `badge ${certificate.isExpired ? 'badge-rose' : 'badge-emerald'}`;
      certBadge.textContent = certificate.isExpired ? 'Expirado' : `Ativo (${certificate.daysRemaining} dias)`;
      certDetails.classList.remove('hidden');
      $('#certDetCnpj').textContent = fmtDoc(certificate.cnpj) || '-';
      $('#certDetName').textContent = certificate.companyName || certificate.subject || '-';
      $('#certDetExpiry').textContent = fmtDateTime(certificate.notAfter);
      $('#certDetDays').textContent = `${num(certificate.daysRemaining)} dias`;
      $('#certDetIssuer').textContent = certificate.issuer || '-';
      $('#certDetThumb').textContent = certificate.thumbprint || '-';
    } else {
      certBadge.className = 'badge badge-rose';
      certBadge.textContent = 'Não configurado';
      certDetails.classList.add('hidden');
    }

    // Company card
    $('#compCnpj').value = fmtDoc(company.cnpj || '');
    $('#compCompanyName').value = company.companyName || '';
    $('#compTradeName').value = company.tradeName || '';
    $('#compIe').value = company.ie || '';
    $('#compIeExempt').checked = Boolean(company.ieExempt);
    $('#compIm').value = company.im || '';
    $('#compCnae').value = company.cnae || '';
    $('#compTaxRegime').value = company.taxRegime || '1';
    $('#compPhone').value = company.phone || '';
    $('#compEmail').value = company.email || '';
    $('#compCep').value = fmtCep(company.zipCode || '');
    $('#compStreet').value = company.street || '';
    $('#compNumber').value = company.number || '';
    $('#compComplement').value = company.complement || '';
    $('#compNeighborhood').value = company.neighborhood || '';
    $('#compCity').value = company.city || '';
    $('#compCityCode').value = company.cityCode || '';
    $('#compState').value = company.state || '';
    $('#compStateCode').value = company.stateCode || '';
    state.compLogoBase64 = company.logoBase64 || '';
    renderLogoPreview();

    // Fiscal card
    $('#fiscEnv').value = fiscal.environment || 'homologation';
    $('#fiscNfeSerie').value = fiscal.nfeSerie ?? 1;
    $('#fiscNfeNext').value = fiscal.nfeNextNumber ?? 1;
    $('#fiscNfceSerie').value = fiscal.nfceSerie ?? 1;
    $('#fiscNfceNext').value = fiscal.nfceNextNumber ?? 1;
    $('#fiscNfceCscId').value = fiscal.nfceCscId || '';
    $('#fiscNfceCsc').value = fiscal.nfceCsc || '';
    $('#fiscNfseSerie').value = fiscal.nfseSerie ?? '1';
    $('#fiscNfseNext').value = fiscal.nfseNextDpsNumber ?? 1;
    $('#fiscDefServiceCode').value = fiscal.defaultServiceCode || '130501';
    $('#fiscDefIssRate').value = fiscal.defaultIssRate ?? 2.0;
    $('#fiscDefCfopIn').value = fiscal.defaultCfopInternal || '5102';
    $('#fiscDefCfopOut').value = fiscal.defaultCfopInterstate || '6102';
    $('#fiscDefCsosn').value = fiscal.defaultCsosn || '102';
    $('#fiscDefOrigin').value = String(fiscal.defaultOrigin ?? '0');
    $('#fiscThermalWidth').value = fiscal.thermalWidth || '80mm';
    populatePrinterSelects();
  }

  function renderLogoPreview() {
    const box = $('#compLogoPreview');
    if (state.compLogoBase64) {
      box.innerHTML = `<img src="${escapeHtml(state.compLogoBase64)}" alt="Logo da Empresa" />`;
    } else {
      box.innerHTML = '<span>Sem Logo</span>';
    }
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf('base64,');
        resolve(idx >= 0 ? res.slice(idx + 7) : res);
      };
      reader.onerror = () => reject(new Error('Falha ao ler arquivo'));
      reader.readAsDataURL(file);
    });
  }

  async function uploadCertificate() {
    const file = $('#certFileInput').files[0];
    const password = $('#certPasswordInput').value;
    if (!file) {
      showToast({ title: 'Arquivo ausente', message: 'Selecione o arquivo .pfx ou .p12 do Certificado A1.', type: 'warn' });
      return;
    }
    if (!password) {
      showToast({ title: 'Senha ausente', message: 'Informe a senha do Certificado A1.', type: 'warn' });
      return;
    }

    const btn = $('#uploadCertBtn');
    btn.disabled = true;
    btn.textContent = 'Validando A1...';
    try {
      const pfxBase64 = await readFileAsBase64(file);
      const res = await api('/api/certificate/upload', {
        method: 'POST',
        body: {
          pfxBase64,
          password,
          autoFillCompany: $('#certAutoFillCheck').checked
        }
      });
      $('#certPasswordInput').value = '';
      $('#certFileInput').value = '';
      await refreshSettings();
      populateSettingsForm();
      showToast({
        title: 'Certificado A1 configurado!',
        message: res.autoFilled
          ? 'Certificado salvo e dados da empresa preenchidos automaticamente.'
          : 'Certificado A1 validado e salvo com criptografia DPAPI.'
      });
    } catch (err) {
      showToast({ title: 'Falha no Certificado A1', message: err.message, type: 'error' });
    } finally {
      btn.disabled = false;
      btn.textContent = 'Salvar Certificado A1';
    }
  }

  async function saveCompanySettings() {
    const uf = $('#compState').value.trim().toUpperCase();
    const company = {
      cnpj: onlyDigits($('#compCnpj').value),
      companyName: $('#compCompanyName').value.trim(),
      tradeName: $('#compTradeName').value.trim(),
      ie: $('#compIe').value.trim(),
      ieExempt: $('#compIeExempt').checked ? 1 : 0,
      im: $('#compIm').value.trim(),
      cnae: $('#compCnae').value.trim(),
      taxRegime: $('#compTaxRegime').value,
      logoBase64: state.compLogoBase64,
      phone: $('#compPhone').value.trim(),
      email: $('#compEmail').value.trim(),
      zipCode: onlyDigits($('#compCep').value),
      street: $('#compStreet').value.trim(),
      number: $('#compNumber').value.trim(),
      complement: $('#compComplement').value.trim(),
      neighborhood: $('#compNeighborhood').value.trim(),
      city: $('#compCity').value.trim(),
      cityCode: onlyDigits($('#compCityCode').value),
      state: uf,
      stateCode: onlyDigits($('#compStateCode').value) || UF_CODES[uf] || ''
    };

    try {
      await api('/api/settings', { method: 'PUT', body: { company } });
      await refreshSettings();
      populateSettingsForm();
      showToast({ title: 'Empresa salva', message: company.companyName || 'Dados atualizados.' });
    } catch (err) {
      showToast({ title: 'Erro ao salvar empresa', message: err.message, type: 'error' });
    }
  }

  async function saveFiscalSettings() {
    const fiscal = {
      environment: $('#fiscEnv').value,
      nfeSerie: num($('#fiscNfeSerie').value, 1),
      nfeNextNumber: num($('#fiscNfeNext').value, 1),
      nfceSerie: num($('#fiscNfceSerie').value, 1),
      nfceNextNumber: num($('#fiscNfceNext').value, 1),
      nfceCscId: $('#fiscNfceCscId').value.trim(),
      nfceCsc: $('#fiscNfceCsc').value.trim(),
      nfseSerie: $('#fiscNfseSerie').value.trim() || '1',
      nfseNextDpsNumber: num($('#fiscNfseNext').value, 1),
      defaultServiceCode: onlyDigits($('#fiscDefServiceCode').value) || '130501',
      defaultIssRate: num($('#fiscDefIssRate').value, 2.0),
      defaultCfopInternal: onlyDigits($('#fiscDefCfopIn').value) || '5102',
      defaultCfopInterstate: onlyDigits($('#fiscDefCfopOut').value) || '6102',
      defaultCsosn: $('#fiscDefCsosn').value,
      defaultOrigin: $('#fiscDefOrigin').value,
      printerA4: $('#fiscPrinterA4').value,
      printerThermal: $('#fiscPrinterThermal').value,
      thermalWidth: $('#fiscThermalWidth').value
    };

    try {
      await api('/api/settings', { method: 'PUT', body: { fiscal } });
      await refreshSettings();
      populateSettingsForm();
      showToast({ title: 'Configurações fiscais salvas', message: 'Numeração, tributação e impressoras atualizadas.' });
    } catch (err) {
      showToast({ title: 'Erro ao salvar configurações', message: err.message, type: 'error' });
    }
  }

  async function runSigeImport(targetBoxEl = null) {
    try {
      const res = await api('/api/import/sige-lite', { method: 'POST' });
      const imp = res.imported || res;
      const msg = res.message || `Empresas: ${imp.companies ?? 0} • Produtos: ${imp.products ?? 0} • Clientes: ${imp.clients ?? 0}`;
      if (targetBoxEl) {
        targetBoxEl.classList.remove('hidden');
        targetBoxEl.innerHTML = `<div class="alert-box alert-ok"><strong>Migração concluída!</strong> ${escapeHtml(msg)}</div>`;
      }
      showToast({ title: 'Dados importados do SIGE Lite!', message: msg, duration: 6000 });
      await refreshSettings();
      if (state.currentView === 'dashboard') loadDashboard();
      if (state.currentView === 'settings') populateSettingsForm();
    } catch (err) {
      if (targetBoxEl) {
        targetBoxEl.classList.remove('hidden');
        targetBoxEl.innerHTML = `<div class="alert-box alert-err"><strong>Falha na importação:</strong> ${escapeHtml(err.message)}</div>`;
      }
      showToast({ title: 'Erro ao importar SIGE Lite', message: err.message, type: 'error' });
    }
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    // Sidebar nav
    $$('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Topbar actions
    $('#topbarNewInvoiceBtn').addEventListener('click', () => switchView('emit'));
    $('#topbarCertBadge').addEventListener('click', () => {
      switchView('settings');
      setTimeout(() => $('#certFileInput')?.focus(), 80);
    });
    $('#envBtnHomolog').addEventListener('click', () => setEnvironment('homologation'));
    $('#envBtnProd').addEventListener('click', () => setEnvironment('production'));

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        switchView('emit');
      } else if (e.key === 'Escape') {
        if (!$('#modalBackdrop').classList.contains('hidden')) closeModal();
        $('#emitClientAutocomplete').classList.add('hidden');
        $('#emitProductAutocomplete').classList.add('hidden');
      }
    });

    // Modal close
    $('#modalCloseBtn').addEventListener('click', closeModal);
    $('#modalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('#modalBackdrop')) closeModal();
    });

    // Dashboard actions
    $('#dashGoCertBtn').addEventListener('click', () => switchView('settings'));
    $('#dashImportSigeBtn').addEventListener('click', () => runSigeImport());
    $('#kpiLowStockCard').addEventListener('click', () => switchView('products', { lowStock: true }));
    $('#kpiClientsCard').addEventListener('click', () => switchView('clients'));
    $('#dashViewAllInvoicesBtn').addEventListener('click', () => switchView('invoices'));
    $('#dashRecentInvoicesBody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      if (act === 'print') openInvoicePrintModal(id, btn.dataset.model);
      else if (act === 'whatsapp') triggerWhatsAppFlow(id);
      else if (act === 'pdf') window.open(`/api/invoices/${id}/pdf?download=1`, '_blank');
      else if (act === 'xml') window.open(`/api/invoices/${id}/xml`, '_blank');
    });

    // Emit view: model pills
    $$('.model-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.emitDraft.model = btn.dataset.model;
        renderEmitView();
      });
    });

    $('#emitResetDraftBtn').addEventListener('click', () => {
      clearTimeout(state.cpfDebounceTimer);
      state.emitDraft = createEmptyDraft(state.emitDraft.model);
      state.lastAutoCnpjLookedUp = '';
      state.lastAutoCepLookedUp = '';
      renderEmitView();
    });

    $('#emitAnonConsumer').addEventListener('change', (e) => {
      state.emitDraft.anonConsumer = e.target.checked;
      renderEmitView();
    });

    // Emit client autocomplete
    const searchClientsAc = debounce(async () => {
      const q = $('#emitClientSearch').value.trim();
      const listEl = $('#emitClientAutocomplete');
      if (!q) {
        listEl.classList.add('hidden');
        return;
      }
      try {
        const res = await api(`/api/clients?q=${encodeURIComponent(q)}`);
        const rows = Array.isArray(res) ? res : (res.clients || []);
        if (!rows.length) {
          listEl.innerHTML = '<div class="autocomplete-item"><span class="ac-sub">Nenhum cliente encontrado. Digite o CNPJ ao lado para buscar na Receita.</span></div>';
        } else {
          listEl.innerHTML = rows.slice(0, 8).map((c) => `
            <div class="autocomplete-item" data-cid="${c.id}">
              <div>
                <div class="ac-main">${escapeHtml(c.name)}</div>
                <div class="ac-sub tabular">${escapeHtml(fmtDoc(c.cpfCnpj))} • ${escapeHtml([c.city, c.state].filter(Boolean).join('/'))}</div>
              </div>
              <span class="badge badge-slate">${escapeHtml(c.personType || 'PJ')}</span>
            </div>
          `).join('');
          listEl.querySelectorAll('[data-cid]').forEach((el) => {
            el.addEventListener('click', () => {
              const chosen = rows.find((r) => String(r.id) === el.dataset.cid);
              if (chosen) applyClientToDraft(chosen);
              $('#emitClientSearch').value = '';
              listEl.classList.add('hidden');
            });
          });
        }
        listEl.classList.remove('hidden');
      } catch {}
    }, 220);

    $('#emitClientSearch').addEventListener('input', searchClientsAc);

    // Emit CPF/CNPJ lookup (button + Enter + auto-trigger on 11 or 14 digits)
    $('#emitLookupCnpjBtn').addEventListener('click', () => {
      clearTimeout(state.cpfDebounceTimer);
      lookupDocumentIntoDraft($('#emitClientDoc').value, false);
    });
    $('#emitClientDoc').addEventListener('input', (e) => {
      clearTimeout(state.cpfDebounceTimer);
      const digits = onlyDigits(e.target.value);
      updateEmitIeFieldState(digits.length === 11);
      if (digits.length === 14 && digits !== state.lastAutoCnpjLookedUp) {
        lookupDocumentIntoDraft(digits, true);
      } else if (digits.length === 11 && digits !== state.lastAutoCnpjLookedUp) {
        state.cpfDebounceTimer = setTimeout(() => {
          if (onlyDigits($('#emitClientDoc').value).length === 11) {
            lookupDocumentIntoDraft(digits, true);
          }
        }, 700);
      }
    });
    $('#emitClientDoc').addEventListener('blur', () => {
      clearTimeout(state.cpfDebounceTimer);
      const digits = onlyDigits($('#emitClientDoc').value);
      if (digits.length === 11 && digits !== state.lastAutoCnpjLookedUp) {
        lookupDocumentIntoDraft(digits, true);
      }
    });
    $('#emitClientDoc').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(state.cpfDebounceTimer);
        lookupDocumentIntoDraft($('#emitClientDoc').value, false);
      }
    });

    $('#emitLookupCepBtn').addEventListener('click', () => {
      lookupCepIntoDraft($('#emitClientCep').value, false);
    });
    $('#emitClientCep').addEventListener('input', (e) => {
      const digits = onlyDigits(e.target.value);
      if (digits.length === 8 && digits !== state.lastAutoCepLookedUp) {
        lookupCepIntoDraft(digits, true);
      }
    });

    // Recalculate CFOP when UF changes manually
    $('#emitClientState').addEventListener('change', () => {
      syncEmitClientFromDom();
      renderEmitItemsTable();
    });

    // Emit product autocomplete
    const searchProductsAc = debounce(async () => {
      const q = $('#emitProductSearch').value.trim();
      const listEl = $('#emitProductAutocomplete');
      if (!q) {
        listEl.classList.add('hidden');
        return;
      }
      try {
        const res = await api(`/api/products?q=${encodeURIComponent(q)}`);
        const rows = Array.isArray(res) ? res : (res.products || []);
        if (!rows.length) {
          listEl.innerHTML = '<div class="autocomplete-item"><span class="ac-sub">Nenhum produto encontrado. Use "+ Item Avulso" para lançar manualmente.</span></div>';
        } else {
          listEl.innerHTML = rows.slice(0, 10).map((p) => `
            <div class="autocomplete-item" data-pid="${p.id}">
              <div>
                <div class="ac-main">${escapeHtml(p.name)}</div>
                <div class="ac-sub tabular">${escapeHtml(p.code || p.barCode || 'Sem cód.')} • NCM ${escapeHtml(p.ncm || '-')} • <strong>${fmtMoney(p.sellingPrice)}</strong></div>
              </div>
              <div>${renderStockBadge(p)}</div>
            </div>
          `).join('');
          listEl.querySelectorAll('[data-pid]').forEach((el) => {
            el.addEventListener('click', () => {
              const chosen = rows.find((r) => String(r.id) === el.dataset.pid);
              if (chosen) {
                state.selectedProductForAdd = chosen;
                $('#emitProductSearch').value = chosen.name;
                $('#emitItemPrice').value = num(chosen.sellingPrice).toFixed(2);
                $('#emitItemQty').focus();
                $('#emitItemQty').select();
              }
              listEl.classList.add('hidden');
            });
          });
        }
        listEl.classList.remove('hidden');
      } catch {}
    }, 200);

    $('#emitProductSearch').addEventListener('input', () => {
      state.selectedProductForAdd = null;
      searchProductsAc();
    });

    $('#emitAddProductBtn').addEventListener('click', () => {
      const typed = $('#emitProductSearch').value.trim();
      if (!state.selectedProductForAdd && !typed) {
        showToast({ title: 'Selecione um item', message: 'Busque um produto ou digite a descrição.', type: 'warn' });
        return;
      }
      const prod = state.selectedProductForAdd || { name: typed, sellingPrice: num($('#emitItemPrice').value) };
      addItemToDraft(prod, $('#emitItemQty').value, $('#emitItemPrice').value);
    });

    $('#emitItemQty').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); $('#emitAddProductBtn').click(); }
    });
    $('#emitItemPrice').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); $('#emitAddProductBtn').click(); }
    });

    $('#emitAddManualItemBtn').addEventListener('click', () => {
      addItemToDraft(null, 1, 0);
    });

    // Emit items table events
    $('#emitItemsBody').addEventListener('input', (e) => {
      const target = e.target;
      const idx = Number(target.dataset.idx);
      if (!Number.isInteger(idx) || !state.emitDraft.items[idx]) return;
      const item = state.emitDraft.items[idx];

      if (target.classList.contains('item-qty-input')) {
        item.quantity = num(target.value, 1);
        recalcEmitTotals();
        const subCell = target.closest('tr').children[6];
        if (subCell) subCell.innerHTML = `<strong>${fmtMoney(num(item.quantity) * num(item.unitPrice))}</strong>`;
      } else if (target.classList.contains('item-price-input')) {
        item.unitPrice = num(target.value, 0);
        recalcEmitTotals();
        const subCell = target.closest('tr').children[6];
        if (subCell) subCell.innerHTML = `<strong>${fmtMoney(num(item.quantity) * num(item.unitPrice))}</strong>`;
      } else if (target.classList.contains('item-field')) {
        const field = target.dataset.field;
        item[field] = target.type === 'number' ? num(target.value) : target.value;
      }
    });

    $('#emitItemsBody').addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('.item-fiscal-toggle');
      if (toggleBtn) {
        const idx = Number(toggleBtn.dataset.idx);
        state.emitDraft.expandedItemIdx = state.emitDraft.expandedItemIdx === idx ? null : idx;
        renderEmitItemsTable();
        return;
      }
      const remBtn = e.target.closest('.item-remove-btn');
      if (remBtn) {
        const idx = Number(remBtn.dataset.idx);
        state.emitDraft.items.splice(idx, 1);
        state.emitDraft.expandedItemIdx = null;
        renderEmitItemsTable();
        recalcEmitTotals();
      }
    });

    // Payment & totals live recalc
    ['#emitDiscount', '#emitFreight', '#emitPaidAmount'].forEach((sel) => {
      $(sel).addEventListener('input', recalcEmitTotals);
    });
    $('#emitPaymentMethod').addEventListener('change', (e) => { state.emitDraft.paymentMethod = e.target.value; });
    $('#emitFreightMode').addEventListener('change', (e) => { state.emitDraft.freightMode = e.target.value; });
    $('#emitNotes').addEventListener('input', (e) => { state.emitDraft.notes = e.target.value; });
    $('#emitDryRun').addEventListener('change', (e) => { state.emitDraft.dryRun = e.target.checked; });

    $('#emitPreviewBtn').addEventListener('click', previewCurrentInvoice);
    $('#emitSubmitBtn').addEventListener('click', submitCurrentInvoice);

    // Click outside autocomplete closes dropdowns
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.autocomplete-wrap')) {
        $('#emitClientAutocomplete').classList.add('hidden');
        $('#emitProductAutocomplete').classList.add('hidden');
      }
    });

    // Invoices view filters & actions
    $('#invFilterMonth').value = currentMonthIso();
    $('#invFilterModel').addEventListener('change', loadInvoices);
    $('#invFilterStatus').addEventListener('change', loadInvoices);
    $('#invFilterMonth').addEventListener('change', loadInvoices);
    $('#invFilterSearch').addEventListener('input', debounce(loadInvoices, 240));

    $('#invExportZipBtn').addEventListener('click', () => {
      const m = $('#invFilterMonth').value || currentMonthIso();
      window.open(`/api/invoices/export-zip?month=${encodeURIComponent(m)}`, '_blank');
    });
    $('#invInutilizarBtn').addEventListener('click', openInutilizarModal);

    $('#invoicesTableBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-inv-act]');
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.invAct;
      if (act === 'print') openInvoicePrintModal(id, btn.dataset.model);
      else if (act === 'whatsapp') triggerWhatsAppFlow(id);
      else if (act === 'pdf') window.open(`/api/invoices/${id}/pdf?download=1`, '_blank');
      else if (act === 'xml') window.open(`/api/invoices/${id}/xml`, '_blank');
      else if (act === 'cce') openCceModal(id);
      else if (act === 'cancel') openCancelInvoiceModal(id);
      else if (act === 'duplicate') {
        try {
          const res = await api(`/api/invoices/${id}/duplicate`, { method: 'POST' });
          const src = res.draft || res.invoice || res;
          const draft = createEmptyDraft(src.model || '55');
          if (src.client) draft.client = { ...draft.client, ...src.client };
          else if (src.clientName) {
            draft.client.name = src.clientName;
            draft.client.cpfCnpj = fmtDoc(src.clientCpfCnpj || '');
            draft.client.phone = src.clientPhone || '';
            draft.client.email = src.clientEmail || '';
          }
          draft.items = Array.isArray(src.items) ? src.items : [];
          draft.discount = num(src.discount);
          draft.freight = num(src.freight);
          draft.paymentMethod = src.payments?.[0]?.method || '17';
          draft.freightMode = src.transport?.modFrete || '9';
          draft.notes = src.notes || '';
          state.emitDraft = draft;
          switchView('emit');
          showToast({ title: 'Nota duplicada', message: 'Dados carregados no formulário de Nova Nota.' });
        } catch (err) {
          showToast({ title: 'Erro ao duplicar', message: err.message, type: 'error' });
        }
      }
    });

    // Products view
    $('#prodSearchInput').addEventListener('input', debounce(loadProducts, 220));
    $('#prodLowStockFilter').addEventListener('change', loadProducts);
    $('#newProductBtn').addEventListener('click', () => openProductModal(null));
    $('#productsTableBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-prod-act]');
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.prodAct;
      const prod = state.products.find((p) => String(p.id) === String(id));
      if (!prod) return;
      if (act === 'edit') openProductModal(prod);
      else if (act === 'stock') openStockMovementModal(prod);
      else if (act === 'delete') {
        if (!window.confirm(`Deseja excluir o produto "${prod.name}"?`)) return;
        try {
          await api(`/api/products/${id}`, { method: 'DELETE' });
          showToast({ title: 'Produto excluído', message: prod.name });
          loadProducts();
        } catch (err) {
          showToast({ title: 'Erro ao excluir', message: err.message, type: 'error' });
        }
      }
    });

    // Clients view
    $('#clientSearchInput').addEventListener('input', debounce(loadClients, 220));
    $('#newClientBtn').addEventListener('click', () => openClientModal(null));
    $('#clientsTableBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-cli-act]');
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.cliAct;
      const cli = state.clients.find((c) => String(c.id) === String(id));
      if (!cli) return;
      if (act === 'edit') openClientModal(cli);
      else if (act === 'emit') {
        state.emitDraft = createEmptyDraft(state.emitDraft.model);
        applyClientToDraft(cli);
        switchView('emit');
      } else if (act === 'delete') {
        if (!window.confirm(`Deseja excluir o cliente "${cli.name}"?`)) return;
        try {
          await api(`/api/clients/${id}`, { method: 'DELETE' });
          showToast({ title: 'Cliente excluído', message: cli.name });
          loadClients();
        } catch (err) {
          showToast({ title: 'Erro ao excluir', message: err.message, type: 'error' });
        }
      }
    });

    // Settings view
    $('#uploadCertBtn').addEventListener('click', uploadCertificate);
    $('#removeCertBtn').addEventListener('click', async () => {
      if (!window.confirm('Remover o Certificado Digital A1 salvo?')) return;
      try {
        await api('/api/certificate', { method: 'DELETE' });
        await refreshSettings();
        populateSettingsForm();
        showToast({ title: 'Certificado removido', message: 'Envie um novo .pfx quando desejar.' });
      } catch (err) {
        showToast({ title: 'Erro ao remover', message: err.message, type: 'error' });
      }
    });

    $('#compLogoPickBtn').addEventListener('click', () => $('#compLogoInput').click());
    $('#compLogoClearBtn').addEventListener('click', async () => {
      state.compLogoBase64 = '';
      renderLogoPreview();
      try {
        await api('/api/settings', { method: 'PUT', body: { company: { logoBase64: '' } } });
        if (state.settings.company) state.settings.company.logoBase64 = '';
        showToast({ title: 'Logo removida', message: 'A logo foi removida das configurações.' });
      } catch (err) {
        showToast({ title: 'Erro ao remover logo', message: err.message, type: 'error' });
      }
    });
    $('#compLogoInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;

      const pickBtn = $('#compLogoPickBtn');
      const prevText = pickBtn.textContent;
      pickBtn.disabled = true;
      pickBtn.textContent = 'Salvando...';

      try {
        const rawDataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Falha ao ler o arquivo de imagem.'));
          reader.readAsDataURL(file);
        });

        let finalDataUrl = rawDataUrl;
        if (file.type !== 'image/svg+xml' && (file.size > 400 * 1024 || !rawDataUrl.startsWith('data:image/'))) {
          finalDataUrl = await new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              const maxSide = 640;
              let w = img.naturalWidth || img.width;
              let h = img.naturalHeight || img.height;
              if (!w || !h) {
                resolve(rawDataUrl);
                return;
              }
              if (w > maxSide || h > maxSide) {
                const ratio = Math.min(maxSide / w, maxSide / h);
                w = Math.max(1, Math.round(w * ratio));
                h = Math.max(1, Math.round(h * ratio));
              }
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, w, h);
              try {
                resolve(canvas.toDataURL('image/png'));
              } catch {
                resolve(rawDataUrl);
              }
            };
            img.onerror = () => resolve(rawDataUrl);
            img.src = rawDataUrl;
          });
        }

        state.compLogoBase64 = finalDataUrl;
        renderLogoPreview();
        await api('/api/settings', {
          method: 'PUT',
          body: { company: { logoBase64: finalDataUrl } }
        });
        if (state.settings.company) {
          state.settings.company.logoBase64 = finalDataUrl;
        }
        showToast({
          title: 'Logo salva!',
          message: 'A imagem foi salva e aparecerá nos PDFs e impressões.'
        });
      } catch (err) {
        showToast({ title: 'Erro ao salvar logo', message: err.message, type: 'error' });
      } finally {
        pickBtn.disabled = false;
        pickBtn.textContent = prevText;
      }
    });

    $('#compLookupCnpjBtn').addEventListener('click', async () => {
      const digits = onlyDigits($('#compCnpj').value);
      if (digits.length !== 14) {
        showToast({ title: 'CNPJ inválido', message: 'Digite os 14 dígitos do CNPJ.', type: 'warn' });
        return;
      }
      try {
        const d = await api(`/api/lookup/cnpj/${digits}`);
        if (d.companyName || d.name) $('#compCompanyName').value = d.companyName || d.name;
        if (d.tradeName) $('#compTradeName').value = d.tradeName;
        if (d.cnae) $('#compCnae').value = d.cnae;
        if (d.zipCode) $('#compCep').value = fmtCep(d.zipCode);
        if (d.street) $('#compStreet').value = d.street;
        if (d.number) $('#compNumber').value = d.number;
        if (d.complement) $('#compComplement').value = d.complement;
        if (d.neighborhood) $('#compNeighborhood').value = d.neighborhood;
        if (d.city) $('#compCity').value = d.city;
        if (d.cityCode) $('#compCityCode').value = d.cityCode;
        if (d.state) {
          $('#compState').value = d.state.toUpperCase();
          $('#compStateCode').value = d.stateCode || UF_CODES[d.state.toUpperCase()] || '';
        }
        if (d.phone) $('#compPhone').value = d.phone;
        if (d.email) $('#compEmail').value = d.email;
        if (d.ie) $('#compIe').value = d.ie;
        showToast({ title: 'CNPJ carregado', message: $('#compCompanyName').value });
      } catch (err) {
        showToast({ title: 'Consulta falhou', message: err.message, type: 'error' });
      }
    });

    $('#compLookupCepBtn').addEventListener('click', async () => {
      const digits = onlyDigits($('#compCep').value);
      if (digits.length !== 8) {
        showToast({ title: 'CEP inválido', message: 'Digite 8 dígitos.', type: 'warn' });
        return;
      }
      try {
        const d = await api(`/api/lookup/cep/${digits}`);
        if (d.street) $('#compStreet').value = d.street;
        if (d.neighborhood) $('#compNeighborhood').value = d.neighborhood;
        if (d.city) $('#compCity').value = d.city;
        if (d.cityCode) $('#compCityCode').value = d.cityCode;
        if (d.state) {
          $('#compState').value = d.state.toUpperCase();
          $('#compStateCode').value = d.stateCode || UF_CODES[d.state.toUpperCase()] || '';
        }
      } catch (err) {
        showToast({ title: 'CEP não encontrado', message: err.message, type: 'error' });
      }
    });

    $('#saveCompanyBtn').addEventListener('click', saveCompanySettings);
    $('#saveFiscalBtn').addEventListener('click', saveFiscalSettings);
    $('#refreshPrintersBtn').addEventListener('click', loadPrinters);

    $('#testSefazBtn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const box = $('#sefazStatusResult');
      btn.disabled = true;
      btn.textContent = 'Consultando SEFAZ...';
      try {
        const res = await api('/api/sefaz/status?model=55');
        box.className = `alert-box ${res.ok ? 'alert-ok' : 'alert-err'}`;
        box.classList.remove('hidden');
        box.innerHTML = `<strong>SEFAZ (${escapeHtml(res.uf || '')} • ${escapeHtml(res.environment || '')}):</strong> cStat ${escapeHtml(res.cStat || '-')} — ${escapeHtml(res.xMotivo || 'OK')}`;
      } catch (err) {
        box.className = 'alert-box alert-err';
        box.classList.remove('hidden');
        box.textContent = `Falha ao consultar SEFAZ: ${err.message}`;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Testar Conexão SEFAZ';
      }
    });

    $('#importSigeBtn').addEventListener('click', () => runSigeImport($('#importSigeResultBox')));
  }

  // ==================== BOOTSTRAP ====================
  async function init() {
    bindEvents();
    try {
      await api('/api/health');
      $('#serverStatusPill').innerHTML = '<span class="dot dot-ok"></span><span>Motor Local Online</span>';
    } catch {
      $('#serverStatusPill').innerHTML = '<span class="dot dot-err"></span><span>Motor Offline</span>';
    }
    await loadDashboard();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
