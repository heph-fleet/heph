from setuptools import find_packages, setup

package_name = "heph_forge_ros2"

setup(
    name=package_name,
    version="0.1.0",
    packages=find_packages(exclude=["test"]),
    data_files=[
        ("share/ament_index/resource_index/packages", ["resource/" + package_name]),
        ("share/" + package_name, ["package.xml"]),
    ],
    install_requires=["setuptools", "requests", "eth-account", "web3"],
    zip_safe=True,
    maintainer="HEPH Robotics Engineering",
    maintainer_email="forge@hephfleet.tech",
    description="HEPH Forge ROS2 Autonomous Finance Package",
    license="MIT",
    tests_require=["pytest"],
    entry_points={
        "console_scripts": [
            "heph_node = heph_forge_ros2.heph_node:main",
        ],
    },
)
