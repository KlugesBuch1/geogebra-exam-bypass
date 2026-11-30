# Switches the Windows radios for the assistant panel.
#
#   powershell -File network-toggle.ps1 -Mode on
#   powershell -File network-toggle.ps1 -Mode off
#   powershell -File network-toggle.ps1 -Mode status
#
# "on" turns airplane mode off and Wi-Fi on. "off" turns Wi-Fi off first and
# airplane mode on afterwards. The result is printed as one JSON line.
#
# Windows has no supported command for airplane mode; Settings itself uses the
# local COM server behind the undocumented IRadioManager interface. Wi-Fi is
# switched through the public Windows.Devices.Radios API, which also avoids
# depending on the localized adapter name.

param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('on', 'off', 'status')]
    [string]$Mode
)

$ErrorActionPreference = 'Stop'

$result = [ordered]@{
    ok       = $false
    mode     = $Mode
    wifi     = @()
    airplane = $null
    error    = $null
}

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
    [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
    [Windows.Devices.Radios.RadioState, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null

    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("db3afbfb-08e6-46c6-aa70-bf9a34c30ab7"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IRadioManager
{
    [PreserveSig] int IsRMSupported(out uint state);
    [PreserveSig] int GetUIRadioInstances(out IntPtr instances);
    [PreserveSig] int GetSystemRadioState(out int enabled, out int param2, out int reason);
    [PreserveSig] int SetSystemRadioState(int enabled);
    [PreserveSig] int Refresh();
    [PreserveSig] int OnHardwareSliderChange(int param1, int param2);
}

public static class AirplaneMode
{
    private static IRadioManager Open()
    {
        Type type = Type.GetTypeFromCLSID(
            new Guid("581333f6-28db-41be-bc7a-ff201f12f3f6"), true);
        return (IRadioManager)Activator.CreateInstance(type);
    }

    public static bool IsAirplaneOn()
    {
        IRadioManager manager = Open();
        try
        {
            int enabled;
            int param2;
            int reason;
            int hr = manager.GetSystemRadioState(out enabled, out param2, out reason);
            if (hr != 0) throw new COMException("GetSystemRadioState failed", hr);
            // The interface reports 0 while airplane mode is on.
            return enabled == 0;
        }
        finally
        {
            Marshal.ReleaseComObject(manager);
        }
    }

    public static void SetAirplane(bool on)
    {
        IRadioManager manager = Open();
        try
        {
            int hr = manager.SetSystemRadioState(on ? 0 : 1);
            if (hr != 0) throw new COMException("SetSystemRadioState failed", hr);
        }
        finally
        {
            Marshal.ReleaseComObject(manager);
        }
    }
}
"@

    # Windows PowerShell 5.1 projects WinRT async operations as COM objects.
    # AsTask from System.Runtime.WindowsRuntime is the adapter to a .NET task.
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and
        $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]

    function Await-Result($operation, [Type]$resultType) {
        $asTask = $asTaskGeneric.MakeGenericMethod($resultType)
        $task = $asTask.Invoke($null, @($operation))
        $task.Wait(-1) | Out-Null
        return $task.Result
    }

    function Get-Radios {
        return Await-Result `
            ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) `
            ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
    }

    function Get-WifiRadios {
        return @(Get-Radios | Where-Object {
            $_.Kind -eq [Windows.Devices.Radios.RadioKind]::WiFi
        })
    }

    function Get-WifiStates {
        return @(Get-WifiRadios | ForEach-Object { [string]$_.State })
    }

    function Wait-WifiState([string]$expected, [int]$timeoutMs = 6000) {
        $deadline = (Get-Date).AddMilliseconds($timeoutMs)
        while ((Get-Date) -lt $deadline) {
            $states = @(Get-WifiStates)
            if ($states.Count -gt 0 -and
                @($states | Where-Object { $_ -ne $expected }).Count -eq 0) {
                return $states
            }
            Start-Sleep -Milliseconds 250
        }
        throw "Wi-Fi did not switch to $expected."
    }

    function Set-WifiState([bool]$on) {
        $target = if ($on) { 'On' } else { 'Off' }
        $radios = @(Get-WifiRadios)
        if ($radios.Count -eq 0) {
            # Desktops may have no Wi-Fi radio at all; airplane mode still works.
            return @()
        }
        foreach ($radio in $radios) {
            if ([string]$radio.State -eq $target) {
                continue
            }
            $state = if ($on) {
                [Windows.Devices.Radios.RadioState]::On
            } else {
                [Windows.Devices.Radios.RadioState]::Off
            }
            $access = Await-Result `
                ($radio.SetStateAsync($state)) `
                ([Windows.Devices.Radios.RadioAccessStatus])
            if ($access -ne [Windows.Devices.Radios.RadioAccessStatus]::Allowed) {
                throw "Windows denied the Wi-Fi change ($access)."
            }
        }
        return @(Wait-WifiState $target)
    }

    function Wait-AirplaneState([bool]$expected, [int]$timeoutMs = 5000) {
        $deadline = (Get-Date).AddMilliseconds($timeoutMs)
        while ((Get-Date) -lt $deadline) {
            if ([AirplaneMode]::IsAirplaneOn() -eq $expected) {
                return
            }
            Start-Sleep -Milliseconds 200
        }
        throw "Airplane mode did not switch to $expected."
    }

    switch ($Mode) {
        'on' {
            # Leave airplane mode first, otherwise the radio may stay blocked.
            [AirplaneMode]::SetAirplane($false)
            Wait-AirplaneState $false
            Set-WifiState $true | Out-Null
        }
        'off' {
            # Cut Wi-Fi before the master radio switch, so no traffic slips out
            # between the two changes.
            Set-WifiState $false | Out-Null
            [AirplaneMode]::SetAirplane($true)
            Wait-AirplaneState $true
        }
    }

    $result.wifi = @(Get-WifiStates)
    $result.airplane = [AirplaneMode]::IsAirplaneOn()
    $result.ok = $true
} catch {
    $result.error = $_.Exception.Message
    try {
        $result.wifi = @(Get-WifiStates)
        $result.airplane = [AirplaneMode]::IsAirplaneOn()
    } catch {
        # Keep the original error; the state may not be readable at all.
    }
}

$result | ConvertTo-Json -Compress -Depth 4
if ($result.ok) {
    exit 0
}
exit 1
