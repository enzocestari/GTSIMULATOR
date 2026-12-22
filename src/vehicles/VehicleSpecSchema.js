// src/vehicles/VehicleSpecSchema.js — Estándar Oficial de Nodos GLB y Catálogo de Pinturas PBR GT7
(function (GT) {
    "use strict";

    // Contrato estandarizado de nombres dentro de cualquier .glb compatible con GTsimulation
    const GLB_STANDARD = {
        nodes: {
            bodySuspension: "Body_Suspension",
            doorL: "Door_L",
            doorR: "Door_R",
            hood: "Hood_Front",
            engineCover: "EngineCover_Rear",
            popUpL: "PopUpLight_L",
            popUpR: "PopUpLight_R",
            steeringWheel: "SteeringWheel",
            pedalGas: "Pedal_Gas",
            pedalBrake: "Pedal_Brake",
            wheelHubs: ["WheelHub_FL", "WheelHub_FR", "WheelHub_RL", "WheelHub_RR"],
            wheels: ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"],
            rotors: ["BrakeRotor_FL", "BrakeRotor_FR", "BrakeRotor_RL", "BrakeRotor_RR"],
            calipers: ["Caliper_FL", "Caliper_FR", "Caliper_RL", "Caliper_RR"]
        },
        sockets: {
            cockpit: "Socket_Camera_Cockpit",
            hood: "Socket_Camera_Hood",
            bumper: "Socket_Camera_Bumper",
            exhaustL: "Socket_Exhaust_L",
            exhaustC: "Socket_Exhaust_C",
            exhaustR: "Socket_Exhaust_R"
        },
        materials: {
            paint: ["Mat_Body_RossoCorsa", "Mat_Body_Paint"],
            caliper: ["Mat_Caliper_Brembo", "Mat_Caliper_Sport"],
            glass: ["Mat_Glass_Lexan"],
            rim: ["Mat_Rim_Speedline", "Mat_Rim_Forged"],
            tire: ["Mat_Tire_Pirelli"],
            brakeLight: ["Mat_Light_Brake_Red"],
            turnL: ["Mat_Light_Turn_L"],
            turnR: ["Mat_Light_Turn_R"],
            reverseLight: ["Mat_Light_Reverse"],
            headLow: ["Mat_Light_Headlight_Low"],
            headHigh: ["Mat_Light_Headlight_High"],
            gauges: ["Mat_Dashboard_Gauges"],
            rotorFront: ["Mat_BrakeRotor_Front"],
            rotorRear: ["Mat_BrakeRotor_Rear"]
        }
    };

    // Catálogo de 8 Pinturas Automotrices PBR Multicapa estilo Gran Turismo 7
    const PAINT_CATALOG = [
        {
            id: "rosso_corsa", name: "Rosso Corsa", swatch: "#d61510",
            albedo: [0.80, 0.015, 0.012], metallic: 0.12, roughness: 0.14,
            clearCoat: 1.0, clearCoatRoughness: 0.022, ior: 1.64, envIntensity: 2.05,
            caliper: [0.95, 0.72, 0.02]
        },
        {
            id: "giallo_modena", name: "Giallo Modena", swatch: "#f5c400",
            albedo: [0.94, 0.70, 0.01], metallic: 0.10, roughness: 0.14,
            clearCoat: 1.0, clearCoatRoughness: 0.022, ior: 1.64, envIntensity: 2.00,
            caliper: [0.85, 0.04, 0.03]
        },
        {
            id: "gt_silver", name: "GT Silver", swatch: "#cfd6df",
            albedo: [0.76, 0.79, 0.84], metallic: 0.78, roughness: 0.16,
            clearCoat: 1.0, clearCoatRoughness: 0.025, ior: 1.62, envIntensity: 2.25,
            caliper: [0.95, 0.72, 0.02]
        },
        {
            id: "sapphire_pearl", name: "Sapphire Pearl", swatch: "#0f52ba",
            albedo: [0.025, 0.19, 0.68], metallic: 0.65, roughness: 0.15,
            clearCoat: 1.0, clearCoatRoughness: 0.020, ior: 1.66, envIntensity: 2.20,
            caliper: [0.95, 0.72, 0.02]
        },
        {
            id: "verde_mantis", name: "Verde Mantis", swatch: "#28b836",
            albedo: [0.06, 0.64, 0.10], metallic: 0.45, roughness: 0.15,
            clearCoat: 1.0, clearCoatRoughness: 0.022, ior: 1.65, envIntensity: 2.10,
            caliper: [0.95, 0.72, 0.02]
        },
        {
            id: "nero_daytona", name: "Nero Daytona", swatch: "#181b20",
            albedo: [0.018, 0.020, 0.024], metallic: 0.55, roughness: 0.13,
            clearCoat: 1.0, clearCoatRoughness: 0.018, ior: 1.68, envIntensity: 2.35,
            caliper: [0.88, 0.05, 0.03]
        },
        {
            id: "bianco_avus", name: "Bianco Avus", swatch: "#f3f5f8",
            albedo: [0.92, 0.93, 0.95], metallic: 0.08, roughness: 0.13,
            clearCoat: 1.0, clearCoatRoughness: 0.020, ior: 1.62, envIntensity: 1.95,
            caliper: [0.88, 0.05, 0.03]
        },
        {
            id: "satin_stealth", name: "Satin Stealth", swatch: "#4a515c",
            albedo: [0.16, 0.18, 0.21], metallic: 0.72, roughness: 0.36,
            clearCoat: 0.22, clearCoatRoughness: 0.28, ior: 1.50, envIntensity: 1.65,
            caliper: [0.95, 0.42, 0.02]
        }
    ];

    GT.GLB_STANDARD = GLB_STANDARD;
    GT.PAINT_CATALOG = PAINT_CATALOG;
})(window.GT = window.GT || {});
