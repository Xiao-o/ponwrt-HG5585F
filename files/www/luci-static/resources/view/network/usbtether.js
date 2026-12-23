'use strict';
'require view';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.usbtether',
	method: 'status',
	expect: { }
});

var callApply = rpc.declare({
	object: 'luci.usbtether',
	method: 'apply',
	params: ['enabled', 'device', 'mode', 'proto', 'ipaddr', 'netmask', 'gateway', 'dns', 'metric'],
	expect: { }
});

function usbtSelect(id, options, current) {
	return E('select', { 'id': id, 'class': 'cbi-input-select' },
		options.map(function(o) {
			return E('option', {
				'value': o[0],
				'selected': (o[0] === current) ? '' : null
			}, o[1]);
		}));
}

function usbtInput(id, current, placeholder) {
	return E('input', {
		'id': id,
		'type': 'text',
		'class': 'cbi-input-text',
		'value': current || '',
		'placeholder': placeholder || ''
	});
}

function usbtRow(id, label, control, desc) {
	var field = [ control ];
	if (desc)
		field.push(E('div', { 'class': 'cbi-value-description' }, desc));
	var row = E('div', { 'class': 'cbi-value', 'id': id }, [
		E('label', { 'class': 'cbi-value-title' }, label),
		E('div', { 'class': 'cbi-value-field' }, field)
	]);
	return row;
}

function usbtStatusSection(status) {
	var devs = (status.devices || []).map(function(s) {
		var p = String(s).split('|');
		return { name: p[0], driver: p[1], state: p[2] || 'unknown' };
	});

	var rows = [];
	if (!devs.length) {
		rows.push(E('tr', {}, [
			E('td', { 'colspan': 3 }, _('未检测到 USB 网络接口。请用数据线连接手机并开启「USB 网络共享」，或插入 USB 网卡 / USB 上网卡。'))
		]));
	} else {
		devs.forEach(function(d) {
			rows.push(E('tr', {}, [
				E('td', d.name),
				E('td', d.driver),
				E('td', d.state)
			]));
		});
	}

	var itf = status.iface || {};
	var itfState;
	if (itf.present === '1')
		itfState = (itf.up === '1')
			? _('已连接，IP: ') + (itf.addr || '-')
			: _('已创建，等待获取地址');
	else
		itfState = _('未创建（未启用或未检测到 USB 接口）');

	return E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, _('当前状态')),
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('接口')),
				E('th', { 'class': 'th' }, _('驱动')),
				E('th', { 'class': 'th' }, _('状态'))
			])
		].concat(rows)),
		E('p', {}, [
			_('USB WAN 接口：') + (itf.device || '-') + ' / ' + (itf.proto || '-') + ' / ' + itfState
		])
	]);
}

return view.extend({
	load: function() {
		return L.resolveDefault(callStatus(), null);
	},

	render: function(status) {
		if (!status || typeof status !== 'object') {
			return E('div', { 'class': 'cbi-map' }, [
				E('h2', {}, _('USB 网络共享')),
				E('div', { 'class': 'alert-message warning' }, _('无法读取状态：luci.usbtether（rpcd）未响应。'))
			]);
		}

		var cfg = status.config || {};
		var enabled = (cfg.enabled === '1') ? '1' : '0';
		var device = cfg.device || 'auto';
		var mode = cfg.mode || 'wan';
		var proto = cfg.proto || 'dhcp';
		var devs = (status.devices || []).map(function(s) {
			var p = String(s).split('|');
			return { name: p[0], driver: p[1], state: p[2] };
		});

		var devOpts = [ [ 'auto', _('自动识别第一个 USB 网络接口') ] ];
		var seen = {};
		devs.forEach(function(d) {
			seen[d.name] = true;
			devOpts.push([ d.name, d.name + ' (' + d.driver + ', ' + (d.state || '') + ')' ]);
		});
		if (device !== 'auto' && !seen[device])
			devOpts.push([ device, device + _(' (当前未检测到)') ]);

		var selEnabled = usbtSelect('usbt_enabled', [
			[ '1', _('启用') ],
			[ '0', _('禁用') ]
		], enabled);

		var selDevice = usbtSelect('usbt_device', devOpts, device);

		var selMode = usbtSelect('usbt_mode', [
			[ 'wan', _('作为 WAN 上联（把 USB 网络经 WiFi / LAN 口共享给内网设备）') ],
			[ 'lan', _('加入 LAN 网桥（仅作为普通有线网口）') ]
		], mode);

		var selProto = usbtSelect('usbt_proto', [
			[ 'dhcp', _('DHCP 自动获取') ],
			[ 'static', _('静态地址') ]
		], proto);

		var inpIp = usbtInput('usbt_ipaddr', cfg.ipaddr, '192.168.42.10');
		var inpMask = usbtInput('usbt_netmask', cfg.netmask || '255.255.255.0', '255.255.255.0');
		var inpGw = usbtInput('usbt_gateway', cfg.gateway, '192.168.42.1');
		var inpDns = usbtInput('usbt_dns', cfg.dns, '223.5.5.5');
		var inpMetric = usbtInput('usbt_metric', cfg.metric || '5', '5');

		var staticBox = E('div', { 'id': 'usbt_static' }, [
			usbtRow('usbt_row_ip', _('IP 地址'), inpIp, null),
			usbtRow('usbt_row_mask', _('子网掩码'), inpMask, null),
			usbtRow('usbt_row_gw', _('网关'), inpGw, _('留空则使用默认网关（手机共享通常自动下发）')),
			usbtRow('usbt_row_dns', _('DNS 服务器'), inpDns, _('多个用空格分隔；留空使用对端下发的 DNS'))
		]);

		var protoRow = usbtRow('usbt_row_proto', _('WAN 协议'), selProto,
			_('USB 上网卡（QMI/MBIM）等非以太网设备，可在「网络 → 接口」中手动用 QMI/MBIM 协议新建接口。'));

		var metricRow = usbtRow('usbt_row_metric', _('路由跃点数 (Metric)'), inpMetric,
			_('数值越小越优先。启用 WAN 模式后会自动把光猫 WiFi 回程 (wwan) 的跃点数设为 20，保证 USB 优先。'));

		var self = this;
		function syncVisible() {
			var m = document.getElementById('usbt_mode').value;
			var p = document.getElementById('usbt_proto').value;
			var isWan = (m !== 'lan');
			protoRow.style.display = isWan ? '' : 'none';
			metricRow.style.display = isWan ? '' : 'none';
			staticBox.style.display = (isWan && p === 'static') ? '' : 'none';
		}
		selMode.addEventListener('change', syncVisible);
		selProto.addEventListener('change', syncVisible);

		var applyBtn = E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'click': function() { return self.handleApply(); }
		}, _('保存并应用'));

		var reloadBtn = E('button', {
			'class': 'btn cbi-button',
			'click': function() { window.location.reload(); }
		}, _('刷新'));

		var map = E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('USB 网络共享')),
			E('div', { 'class': 'cbi-map-descr' },
				_('将手机 USB 共享网络、USB 网卡或 USB 上网卡接入的网络，经本机 WiFi 与 LAN 口转发共享给内网设备。插入/拔出 USB 设备后会自动重新识别。')),
			usbtStatusSection(status),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('设置')),
				usbtRow('usbt_row_enabled', _('USB 网络共享'), selEnabled,
					_('启用后自动创建 usbwan 接口（DHCP/静态）并加入防火墙 WAN 区域（NAT 转发）。')),
				usbtRow('usbt_row_device', _('USB 网络接口'), selDevice,
					_('auto 会按插入顺序自动选用第一个 USB 网络接口。')),
				usbtRow('usbt_row_mode', _('使用方式'), selMode, null),
				protoRow,
				staticBox,
				metricRow
			]),
			E('div', { 'class': 'cbi-page-actions' }, [ applyBtn, ' ', reloadBtn ])
		]);

		syncVisible();
		return map;
	},

	handleApply: function() {
		function g(id) {
			var el = document.getElementById(id);
			return el ? String(el.value) : '';
		}
		var mode = g('usbt_mode');
		var proto = (mode === 'lan') ? 'dhcp' : g('usbt_proto');
		var data = {
			enabled: g('usbt_enabled'),
			device: g('usbt_device'),
			mode: mode,
			proto: proto,
			ipaddr: g('usbt_ipaddr'),
			netmask: g('usbt_netmask') || '255.255.255.0',
			gateway: g('usbt_gateway'),
			dns: g('usbt_dns'),
			metric: g('usbt_metric') || '5'
		};
		if (mode !== 'lan' && proto === 'static' && !data.ipaddr) {
			ui.addNotification(null, E('p', _('静态地址模式必须填写 IP 地址。')), 'error');
			return Promise.resolve();
		}
		if (!/^[0-9]+$/.test(data.metric))
			data.metric = '5';

		ui.showModal(_('应用设置'), [
			E('p', { 'class': 'spinning' }, _('正在保存并重新加载网络...'))
		]);

		return L.resolveDefault(callApply(data), null).then(function(res) {
			ui.hideModal();
			if (!res) {
				ui.addNotification(null, E('p', _('应用失败：rpcd 后端未响应。')), 'error');
				return;
			}
			ui.addNotification(null, E('p', _('已保存并应用，页面即将刷新。')), 'info');
			window.setTimeout(function() { window.location.reload(); }, 2500);
		});
	}
});
