"""Deterministic permission repair overlay for the pinned complete BlackBox source."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
CORE = 'Bcore/src/main/java/top/niunaijun/blackbox/'
SERVICE = CORE + 'fake/service/'


def expected_changes(read_original):
    """Return exact changed/new core source bytes using pristine upstream as the input."""
    edits = {}

    def text(relative):
        return edits.get(relative, read_original(relative)).decode()

    def replace(relative, old, new):
        source = text(relative)
        if source.count(old) != 1:
            raise ValueError('Permission patch anchor changed: ' + relative)
        edits[relative] = source.replace(old, new, 1).encode()

    def between(relative, start, end, new):
        source = text(relative)
        if source.count(start) != 1 or source.count(end) != 1:
            raise ValueError('Permission patch section changed: ' + relative)
        begin, finish = source.index(start), source.index(end)
        if finish <= begin:
            raise ValueError('Permission patch section order changed: ' + relative)
        edits[relative] = (source[:begin] + new + source[finish:]).encode()

    am = SERVICE + 'IActivityManagerProxy.java'
    replace(am, 'import top.niunaijun.blackbox.fake.hook.ProxyMethod;',
            'import top.niunaijun.blackbox.fake.hook.ProxyMethod;\nimport top.niunaijun.blackbox.fake.hook.ProxyMethods;')
    replace(am, '        BRSingleton.get(iActivityManager)._set_mInstance(proxy);',
            '        BRSingleton.get(iActivityManager)._set_mInstance(proxy);\n        PermissionBridge.refreshPermissionCaches(null);')
    replace(am, '            String methodName = method.getName();',
            '            String methodName = method.getName();\n'
            '            if ("checkPermission".equals(methodName) || "checkPermissionForDevice".equals(methodName)) throw e;')
    replace(am, '        } catch (Exception e) {\n            Slog.e(TAG, "ActivityManager invoke: Unexpected error in " + method.getName(), e);',
            '        } catch (Exception e) {\n'
            '            if ("checkPermission".equals(method.getName()) || "checkPermissionForDevice".equals(method.getName())) throw e;\n'
            '            Slog.e(TAG, "ActivityManager invoke: Unexpected error in " + method.getName(), e);')
    replace(am, '    public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {\n        try {',
            '    public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {\n'
            '        if ("startActivity".equals(method.getName())\n'
            '                && PermissionBridge.isPermissionRequest(\n'
            '                    top.niunaijun.blackbox.utils.compat.StartActivityCompat.getIntent(args), args)) {\n'
            '            return super.invoke(proxy, method, args);\n'
            '        }\n'
            '        try {')
    between(am, '    @ProxyMethod("checkPermission")', '    private static boolean isAudioPermission(',
            '    @ProxyMethods({"checkPermission", "checkPermissionForDevice"})\n'
            '    public static class checkPermission extends MethodHook {\n'
            '        @Override\n'
            '        protected Object hook(Object who, Method method, Object[] args) throws Throwable {\n'
            '            return PermissionBridge.forwardProcess(who, method, args);\n'
            '        }\n    }\n\n')

    pm = SERVICE + 'IPackageManagerProxy.java'
    replace(pm, '        addMethodHook(new CheckSelfPermission());',
            '        addMethodHook(new CheckSelfPermission());\n'
            '        addMethodHook("checkUidPermission", new PermissionBridge.UidHook());')
    between(pm, '    @ProxyMethod("checkPermission")', '    @ProxyMethod("getDrawable")',
            '    @ProxyMethod("checkPermission")\n'
            '    public static class SimpleAudioPermissionHook extends MethodHook {\n'
            '        @Override\n'
            '        protected Object hook(Object who, Method method, Object[] args) throws Throwable {\n'
            '            return PermissionBridge.forwardPackage(who, method, args);\n'
            '        }\n    }\n\n'
            '    @ProxyMethod("checkSelfPermission")\n'
            '    public static class CheckSelfPermission extends MethodHook {\n'
            '        @Override\n'
            '        protected Object hook(Object who, Method method, Object[] args) throws Throwable {\n'
            '            return PermissionBridge.forwardPackage(who, method, args);\n'
            '        }\n    }\n\n'
            '    @ProxyMethod("shouldShowRequestPermissionRationale")\n'
            '    public static class ShouldShowRequestPermissionRationale extends MethodHook {\n'
            '        @Override\n'
            '        protected Object hook(Object who, Method method, Object[] args) throws Throwable {\n'
            '            return PermissionBridge.forwardPackage(who, method, args);\n'
            '        }\n    }\n\n'
            '    @ProxyMethod("requestPermissions")\n'
            '    public static class RequestPermissions extends MethodHook {\n'
            '        @Override\n'
            '        protected Object hook(Object who, Method method, Object[] args) throws Throwable {\n'
            '            return PermissionBridge.forwardPackage(who, method, args);\n'
            '        }\n    }\n\n')
    between(pm, '                if (packageInfo.requestedPermissions != null && packageInfo.requestedPermissionsFlags != null) {',
            '                return packageInfo;',
            '                PermissionBridge.updatePermissionFlags(packageInfo);\n')

    permission = SERVICE + 'IPermissionManagerProxy.java'
    replace(permission, '        BRActivityThread.getWithException()._set_sPermissionManager(proxyInvocation);',
            '        BRActivityThread.getWithException()._set_sPermissionManager(proxyInvocation);\n'
            '        PermissionBridge.refreshPermissionCaches(proxyInvocation);')
    replace(permission, '        addMethodHook(new PkgMethodProxy("shouldShowRequestPermissionRationale"));',
            '        addMethodHook("checkPermission", new PermissionBridge.PackageHook());\n'
            '        addMethodHook("checkUidPermission", new PermissionBridge.UidHook());\n'
            '        addMethodHook("shouldShowRequestPermissionRationale", new PermissionBridge.PackageHook());\n'
            '        addMethodHook("isPermissionRevokedByPolicy", new PermissionBridge.PackageHook());')

    common = SERVICE + 'ActivityManagerCommonProxy.java'
    replace(common, '            assert intent != null;',
            '            assert intent != null;\n'
            '            if (PermissionBridge.isPermissionRequest(intent, args)) {\n'
            '                return PermissionBridge.forwardRequest(who, method, args);\n'
            '            }')
    instrumentation = CORE + 'fake/delegate/BaseInstrumentationDelegate.java'
    replace(instrumentation, '    private void resolveVirtualActivityIntent(Context context, Intent intent) {',
            '    private void resolveVirtualActivityIntent(Context context, Intent intent) {\n'
            '        if (intent != null && "android.content.pm.action.REQUEST_PERMISSIONS".equals(intent.getAction())) return;')
    edits[SERVICE + 'PermissionBridge.java'] = (HERE / 'permission/PermissionBridge.java').read_bytes()
    return edits


def prepare_permission_patch(root, updates):
    changes = expected_changes(lambda relative: (root / relative).read_bytes())
    for relative, content in changes.items():
        target = root / relative
        if relative.endswith('/PermissionBridge.java') and target.exists():
            raise ValueError('Unexpected existing permission bridge')
        if target in updates:
            raise ValueError('Conflicting permission patch: ' + relative)
        updates[target] = content.decode()
    return changes
